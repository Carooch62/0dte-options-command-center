"""Versioned, equal-budget news selection for isolated staging only."""
import hashlib
from datetime import datetime, timezone
from pathlib import Path
import json
from quality import ET, directional_momentum, freshness, number, parse_time
from execution_engine import comparable, crossing, load_previous, momentum_state

POLICY = 'news-session-switchback-v1'

def trigger_news_priority(rows, now, data_dir, session):
    """A pre-news proxy for the existing stock gates, not a qualification result."""
    if session != 'OPEN':
        return []
    previous = load_previous(Path(data_dir) / 'scan-history.json')
    if not comparable({'generated_at': now.isoformat()}, previous):
        return []
    prior = {row.get('ticker'): row for row in previous.get('candidates', [])}
    def ready(row):
        old = prior.get(row.get('ticker'))
        if not old:
            return False
        bar, previous_bar = parse_time(row.get('bar_end')), parse_time(old.get('bar_end'))
        m5, m15 = number(row.get('move_5m')), number(row.get('recent_move'))
        return (row.get('bar_complete') is True and bar and previous_bar and previous_bar < bar <= now
                and bar.astimezone(ET).date() == now.astimezone(ET).date()
                and freshness(row.get('bar_end'), now, max_age=8) == 'RECENT'
                and directional_momentum(row.get('direction'), m5, m15)
                and m5 is not None and abs(m5) >= .25
                and (number(row.get('volume_ratio'), 0) >= 1.5 or number(row.get('volume_acceleration'), 0) >= 1.25)
                and crossing(row, old) and momentum_state(row, old) != 'DECAYING')
    return [row for row in rows if ready(row)]


def select_news(rows, now=None, data_dir='data', *, test_priority=False, session=None):
    now = now or datetime.now(timezone.utc)
    marker = Path(data_dir) / 'staging-environment.json'
    isolated = marker.exists() and json.loads(marker.read_text()).get('environment') == 'staging'
    day = now.astimezone(ET).date().isoformat()
    # Assignment is fixed before each session, not selected from its outcomes.
    arm = ('TOP50' if int(hashlib.sha256((POLICY + day).encode()).hexdigest(), 16) % 2 == 0 else 'TOP40_ROTATE10') if isolated else 'TOP50'
    if test_priority and not isolated:
        priority = trigger_news_priority(rows, now, data_dir, session)
        names = {r['ticker'] for r in priority}
        selected = (priority + [r for r in rows if r['ticker'] not in names])[:50]
        return selected, {'policy': 'isolated-trigger-first-v1', 'environment': 'isolated_test',
                          'arm': 'TRIGGER_FIRST' if priority else 'TOP50_FALLBACK',
                          'session_date': day, 'budget': 50, 'selected': [r['ticker'] for r in selected],
                          'priority_selected': [r['ticker'] for r in selected if r['ticker'] in names],
                          'selected_at': now.isoformat(), 'ranking_effect': 'NONE',
                          'limitations': 'News lookup order only. Pre-news priority is not a catalyst confirmation or a trade.'}
    if arm == 'TOP50' or len(rows) <= 50:
        selected = rows[:50]
    else:
        remainder = sorted(rows[40:], key=lambda r: r['ticker'])
        slot = int(now.timestamp() // 900)
        start = (slot * 10) % len(remainder)
        selected = rows[:40] + [remainder[(start + i) % len(remainder)] for i in range(10)]
    return selected, {'policy': POLICY if isolated else 'production-top50',
                      'environment': 'staging' if isolated else 'production',
                      'arm': arm, 'session_date': day, 'budget': 50,
                      'selected': [r['ticker'] for r in selected],
                      'selected_at': now.isoformat(), 'ranking_effect': 'STAGING_ONLY' if isolated else 'NONE',
                      'limitations': 'Session-level deterministic assignment, not a randomized causal result. Compare coverage, failures and runtime before strategy outcomes.'}
