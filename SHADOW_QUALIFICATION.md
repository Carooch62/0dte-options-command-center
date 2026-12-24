# Stock trigger comparison

This study measures stock movement only. It cannot qualify an option, promote a recommendation, change ranking or establish an executable return.

## Selection

The existing isolated scanner records one row set per successful open-session test scan in `data/shadow-qualification.json`. It resets for a new session. Read prior dates at their original Git revision. Retain the scan ID, first successful push time, publication commit and file blob ID. Check each expected scan against its original commit. Missing records count as coverage gaps. Never recreate a prospective record after observing outcomes.

Use completed crossings with confirmed direction and current data. The baseline requires the existing setup, catalyst and momentum or acceleration checks. The two alternatives independently add to the baseline. Only the missing company catalyst can be waived.

- Momentum requires both momentum and acceleration.
- Sector or world events require independent evidence reviewed by scan generation. Unverified events remain unknown. Do not interpret a missing review as evidence that nothing happened.

The optional isolated input `data/shadow-event-reviews.json` is a JSON array of public evidence reviewed before the scan. Each item needs ticker, direction (UP or DOWN), kind (sector or world), primary_url (HTTPS), exposure (why this company is affected), primary_verified and direction_verified (booleans), and offset-aware published_at, received_at, reviewed_at and expires_at. The reviewer must substantiate the source, economic link and direction independently of the resulting price move. The collector validates fields and dates. It cannot verify the truth of a review. An absent file supplies no evidence. Never put private data in this repository.

## Outcome measurement

Use the first completed five-minute regular-session bar ending strictly after the successful publication as the stock reference. Exclude stale publications. Measure the directional change in basis points to the exact closes 5, 10 and 15 minutes later. A price decline favors a DOWN trigger. Flat moves count in the denominator. Missing, interpolated and outside-session observations receive no numeric return.

Use a private working directory for inputs and output. Prepare a JSON mapping from scan IDs to the original timezone-aware push completion times and a single Robinhood historical data object with a results array. Request raw five-minute regular-session equity bars without adjustments. Supply all selected symbols, no accounts, and one source only. Run from the isolated checkout with the three local paths below.

```sh
python shadow_qualification.py /private/records.json /private/publications.json /private/history.json
```

The report counts one observation per scan and ticker. Candidates can be in both alternatives. Show the incremental groups, coverage, favorable fraction, mean, median and outlier sensitivity separately. A zero-observation group provides no performance estimate. No new scanner schedule or automatic broker requests are created. Historical reconstructions and prospective results must remain separate.

## Holding time comparison

Use each group's `matched` section for comparisons across exits. All three windows must have observations for the same scan and ticker. The original separate window summaries retain every available observation for coverage checks. Keep exclusions visible, especially near the session close.

Compare five versus fifteen minutes first. Treat five versus ten and ten versus fifteen as secondary checks. Differences are earlier minus later directional stock moves in basis points. A higher value can mean a smaller loss. Equal values stay ties. A zero count yields no estimate. Repeat the comparison by session and without the largest move before drawing conclusions.

Option research must remain separate. Before observing future outcomes, fix the exact displayed contract, scan, rank, build, filters, clocks, entry ask and quoted size. Use only authorized fresh same-contract bids with positive size at the designated exits. Keep missing observations missing. Apply costs consistently and distinguish a better exit from a profitable exit. Historical bar closes cannot substitute for bid and ask observations. No broker requests or exit decisions are made by this report.
