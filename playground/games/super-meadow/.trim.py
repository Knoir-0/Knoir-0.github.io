import re
lines = open('.smoke.js').read().split('\n')
start = next(i for i, l in enumerate(lines) if 'trace.push(`J x=' in l)
end = next(i for i, l in enumerate(lines) if 'T.updateEnemies(dt)' in l)
print('removing lines', start + 1, 'to', end)
del lines[start:end]
open('.smoke.js', 'w').write('\n'.join(lines))