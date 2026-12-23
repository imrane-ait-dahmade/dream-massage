"""Run workflow side-effect steps locally against fake date, curl and flyctl.

Requires Python + PyYAML and jq; no network, credentials or production calls.
Run from repository root: python .github/scripts/test-fly-schedule.py
"""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import yaml

ROOT = Path(__file__).resolve().parents[2]


def step(workflow, name):
    data = yaml.safe_load((ROOT / '.github/workflows' / workflow).read_text())
    steps = next(iter(data['jobs'].values()))['steps']
    return next(s for s in steps if s.get('name') == name)


def run(code, env):
    return subprocess.run(['bash', '-e', '-o', 'pipefail', '-c', code], cwd=ROOT,
                          env=env, text=True, capture_output=True, check=True)


with tempfile.TemporaryDirectory() as tmp:
    p = Path(tmp)
    binaries = {
        'date': '''#!/bin/bash
if [[ "$*" == *%H%M* ]]; then echo "$FAKE_CLOCK"; else echo 2026-12-23T00:00:00Z; fi
''',
        'flyctl': '''#!/bin/bash
printf 'flyctl %s\\n' "$*" >> "$CALLS"
case "$*" in
  "--version") echo fake ;;
  "machines list"*) echo "$MACHINES" ;;
  "machine stop"*) echo stopped ;;
  "machine start"*) echo started ;;
  "machine status"*) echo '{"state":"stopping"}' ;;
  *) exit 3 ;;
esac
''',
        'curl': '''#!/bin/bash
printf 'curl\\n' >> "$CALLS"
while (( $# )); do
  if [[ "$1" == '-o' ]]; then shift; printf '{"ok":true,"recovered":0}' > "$1"; fi
  shift
done
printf 200
''',
        'sleep': '#!/bin/bash\nexit 0\n',
    }
    for name, code in binaries.items():
        (p / name).write_text(code); (p / name).chmod(0o755)
    log = p / 'calls'; output = p / 'output'
    env = os.environ | {'PATH': f'{p}:{os.environ["PATH"]}', 'CALLS': str(log),
                       'GITHUB_OUTPUT': str(output), 'FAKE_CLOCK': '0000',
                       'MACHINES': json.dumps([{'id': 'test', 'name': 'test', 'state': 'started'}]),
                       'FLY_APP': 'fake', 'FLY_API_TOKEN': 'fake', 'PROD_URL': 'https://invalid.test',
                       'RUNNING_STATE': 'started', 'TARGET_STATE': 'started',
                       'CRON_SECRET': 'fake', 'SHIFT_AUTOMATION_SECRET': ''}
    night = 'fly-stop-night.yml'
    initial = step(night, 'Check actual safe time window')['run']
    recovery = step(night, 'Finalize recoverable stale sessions before stop')
    stop = step(night, 'Stop Fly machine(s)')
    # All externally effectful steps depend on the initial decision.
    for workflow in [night, 'fly-start-morning.yml', 'fly-keepalive-morning.yml']:
        data = yaml.safe_load((ROOT / '.github/workflows' / workflow).read_text())
        for item in next(iter(data['jobs'].values()))['steps'][2:]:
            assert item['if'] == "steps.window.outputs.allowed == 'true'", item
    for clock in ['0836', '1109', '0755', '0500', '2345', 'invalid']:
        env['FAKE_CLOCK'] = clock
        output.write_text(''); log.write_text('')
        run(initial, env); assert output.read_text() == 'allowed=false\n', clock
        # Simulate time advancing after initial approval: same side-effect steps must fail closed.
        run(recovery['run'], env); run(stop['run'], env)
        assert not log.read_text(), (clock, log.read_text())
    for clock in ['0000', '0200', '0400', '0459']:
        env['FAKE_CLOCK'] = clock; output.write_text(''); run(initial, env)
        assert output.read_text() == 'allowed=true\n', clock
    env['FAKE_CLOCK'] = '0200'; log.write_text('')
    run(recovery['run'], env); run(stop['run'], env)
    assert 'curl\n' in log.read_text() and 'machine stop test' in log.read_text()
    env['MACHINES'] = json.dumps([{'id': 'test', 'name': 'test', 'state': 'stopped'}]); log.write_text('')
    run(recovery['run'], env); run(stop['run'], env)
    assert 'curl\n' not in log.read_text() and 'machine stop test' not in log.read_text()
    # Delayed morning start/keepalive cannot wake the closed shop.
    env['FAKE_CLOCK'] = '0200'; log.write_text('')
    for workflow, names in [
        ('fly-start-morning.yml', ['Start Fly machine(s)', 'Health check (warm up + verify)']),
        ('fly-keepalive-morning.yml', ['Ping health endpoint', 'Ensure machine is started (fallback)'])]:
        for name in names: run(step(workflow, name)['run'], env)
    assert not log.read_text()
    print('✓ delayed shutdown, boundary, closure, stopped machine, delayed startup and keepalive')
