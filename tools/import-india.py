# GeoNames cities500 and admin1CodesASCII, CC BY 4.0. See docs/work-areas.md.
import json
import sys
import zipfile
from collections import Counter
from pathlib import Path

states = {row[0][3:]: row[2] for line in Path(sys.argv[2]).read_text(encoding='utf8').splitlines()
          if line.startswith('IN.') for row in [line.split('\t')]}
with zipfile.ZipFile(sys.argv[1]) as source:
    rows = [line.decode().split('\t') for line in source.open('cities500.txt')
            if line.split(b'\t')[8] == b'IN']
rows.sort(key=lambda r: (-int(r[14]), int(r[0])))
counts = Counter((r[2], r[10]) for r in rows)
used = set()
data = []
aliases = {'Bengaluru':'Bangalore','Mumbai':'Bombay','Chennai':'Madras','Kolkata':'Calcutta',
           'Rajamahendravaram':'Rajahmundry','Gurgaon':'Gurugram','Gurugram':'Gurgaon','Visakhapatnam':'Vizag','Kochi':'Cochin',
           'Thiruvananthapuram':'Trivandrum','Puducherry':'Pondicherry','Noida':'New Okhla',
           'Mysuru':'Mysore','Mysore':'Mysuru','Prayagraj':'Allahabad','Allahabad':'Prayagraj'}
for row in rows:
    name, code = row[2].strip(), row[10]
    state = states.get(code, 'India')
    key = name
    if name in used:
        key = f'{name}, {state}'
        if counts[(name, code)] > 1 or key in used:
            key += ' #' + row[0]
    used.add(key)
    native = sorted({n for n in row[3].split(',') if 1 < len(n) < 70 and any('\u0900' <= c <= '\u0dff' for c in n)})
    data.append([key, state, float(row[4]), float(row[5]),aliases.get(name,''),native])
assert len(used) == len(rows)
Path('backend/src/domain/india.json').write_text(json.dumps(data,separators=(',',':'))+'\n',encoding='utf8')
