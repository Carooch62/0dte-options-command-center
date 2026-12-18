"""Decrypt a bounded discovery artifact locally with its ephemeral test key."""
import argparse
import json
import subprocess
import sys
from zipfile import ZipFile

p = argparse.ArgumentParser()
p.add_argument("archive")
p.add_argument("certificate")
p.add_argument("key")
arg = p.parse_args()
with ZipFile(arg.archive) as z:
    entries = z.infolist()
    if len(entries) != 1 or entries[0].filename != "discovery.der" or not 0 < entries[0].file_size <= 100_000:
        p.exit(1, "Unexpected encrypted artifact contents.\n")
    ciphertext = z.read(entries[0])
raw = subprocess.check_output(["openssl","cms","-decrypt","-binary","-inform","DER",
                              "-recip",arg.certificate,"-inkey",arg.key],input=ciphertext,timeout=10)
data = json.loads(raw)
if (data.get("format") != "alpaca-discovery-only-v1" or not isinstance(data.get("scan"),dict)
    or not isinstance(data.get("contracts"),list) or len(data["contracts"]) > 20):
    p.exit(2, "Unexpected discovery document.\n")
for row in data["contracts"]:
    if not isinstance(row,dict) or set(row) != {"occ_symbol","ticker","expiry","side","strike"}:
        p.exit(2, "Unexpected discovery metadata.\n")
json.dump(data,sys.stdout,ensure_ascii=True)
