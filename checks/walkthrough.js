// 실습 1~11 을 엔진만으로 처음부터 끝까지 진행해 보는 점검 스크립트임
// 사용: node walkthrough.js <netlab3d 폴더>
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const failures = [];
const context = vm.createContext({ console: { ...console, assert: (condition, label) => { if (!condition) failures.push(`self-check: ${label}`); } } });
for (const file of ['labs.js', 'engine.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.T = { classroom: CLASSROOM_TOPOLOGY, staticRouting: STATIC_ROUTING_TOPOLOGY, dhcp: DHCP_TOPOLOGY, dns: DNS_TOPOLOGY };', context);
const { LAB_DEFINITIONS, NetEngine: E, T } = context;
E.runSelfChecks(T);

function runLab(labId, actions) {
  const lab = LAB_DEFINITIONS.find(item => item.id === labId);
  const world = E.startLabWorld(lab);
  const progress = E.createProgress(world);
  const sessions = {};
  const log = [];
  const commit = () => { E.refreshNetworkState(world); E.advanceProgress(lab, world, progress); };
  const helpers = {
    world, progress,
    cmd(deviceId, text) { const result = E.runHostCommand(world, deviceId, text); log.push(...result.lines); commit(); return result.lines.join('\n'); },
    cli(deviceId, text) { sessions[deviceId] ??= E.createCliSession(); const lines = E.runCliCommand(world, deviceId, sessions[deviceId], text); log.push(...lines); commit(); return lines.join('\n'); },
    plug(cableId, endIndex, deviceId, portName) { const r = E.plugCable(world, cableId, endIndex, deviceId, portName); if (!r.ok) throw new Error(r.message); commit(); },
    unplug(cableId, endIndex) { E.unplugCable(world, cableId, endIndex); commit(); },
    ip(deviceId, address, mask, gateway = '', dns = '') { E.setStaticIp(world, deviceId, address, mask, gateway, dns); commit(); },
    dhcp(deviceId) { E.setDhcpMode(world, deviceId); commit(); },
    inspect(deviceId) { E.recordEvent(world, 'inspect', { deviceId }); commit(); },
    browse(deviceId, url) { const r = E.browse(world, deviceId, url); commit(); return r; },
    quiz(optionText) { const step = lab.steps[progress.stepIndex]; const ok = E.answerQuiz(world, step, progress.enteredSequence, optionText); commit(); return ok; },
    quizOptions() { const step = lab.steps[progress.stepIndex]; return E.quizOptions(step, world, progress.enteredSequence); },
    step: () => lab.steps[progress.stepIndex]?.id ?? 'DONE',
    expectStep(id) { if (helpers.step() !== id) failures.push(`${labId}: expected step ${id}, got ${helpers.step()}`); },
  };
  commit();
  try {
    actions(helpers);
  } catch (error) {
    failures.push(`${labId}: threw ${error.stack}`);
  }
  // 설명, 힌트, 정답 문자열이 모두 오류 없이 만들어지는지 확인함
  for (const step of lab.steps) {
    for (const value of [step.instruction, step.explanation, step.answer, ...step.hints]) {
      try { E.resolveText(value, world, progress.enteredSequence); } catch (error) { failures.push(`${labId}/${step.id}: text error ${error.message}`); }
    }
  }
  const status = progress.stepIndex >= lab.steps.length ? 'DONE' : `stuck at ${helpers.step()} (${progress.stepIndex + 1}/${lab.steps.length})`;
  console.log(`${labId}: ${status}`);
  if (status !== 'DONE') failures.push(`${labId}: ${status}`);
  return { helpers, log };
}

runLab('lab1-cabling', h => {
  h.plug('cable1', 0, 'pcA', 'eth0'); h.plug('cable1', 1, 'sw1', 'Fa0/3');
  h.plug('cable2', 0, 'pcB', 'eth0'); h.plug('cable2', 1, 'sw1', 'Fa0/7');
  h.inspect('sw1');
  h.expectStep('first-ping');
  h.cmd('pcA', 'ping 192.168.10.20');
});

runLab('lab2-ip-ping', h => {
  h.ip('pcA', '192.168.10.10', '255.255.255.0'); h.ip('pcB', '192.168.10.20', '255.255.255.0');
  h.cmd('pcA', 'ipconfig'); h.cmd('pcA', 'ping 192.168.10.20');
});

runLab('lab3-troubleshooting', h => {
  h.cmd('pcA', 'ping 192.168.10.20'); h.inspect('pcB'); h.plug('cable2', 1, 'sw1', 'Fa0/4'); h.cmd('pcA', 'ping 192.168.10.20');
  h.cmd('pcA', 'ping 192.168.10.20'); h.inspect('sw1'); h.cmd('pcB', 'ipconfig'); h.ip('pcB', '192.168.10.30', '255.255.255.0');
  h.cmd('pcA', 'ping 192.168.10.30');
});

runLab('lab4-mac-table', h => {
  h.cmd('pcB', 'ipconfig /all');
  const empty = h.cli('sw1', 'show mac address-table');
  if (!empty.includes('Total Mac Addresses for this criterion: 0')) failures.push('lab4: table should start empty');
  h.cmd('pcA', 'ping 192.168.10.20');
  h.cli('sw1', 'sh mac add');
  h.expectStep('quiz-port');
  if (h.quiz('Fa0/1')) failures.push('lab4: wrong quiz answer accepted');
  h.quiz('Fa0/2');
  // PC A 랜선을 옮기면 통과하면 안 됨
  h.unplug('cable1', 1); h.plug('cable1', 1, 'sw1', 'Fa0/5');
  h.expectStep('move-pc-b');
  h.unplug('cable2', 1); h.plug('cable2', 1, 'sw1', 'Fa0/6');
  h.expectStep('relearn');
  const table = h.cli('sw1', 'show mac address-table');
  if (table.includes('4d0b')) failures.push('lab4: pc b entry should be flushed before ping');
  h.cmd('pcA', 'ping 192.168.10.20');
  const relearned = h.cli('sw1', 'show mac address-table');
  if (!/001a\.2b3c\.4d0b\s+DYNAMIC\s+Fa0\/6/.test(relearned)) failures.push('lab4: relearn on Fa0/6 missing\n' + relearned);
});

runLab('lab5-router-gateway', h => {
  const brief = h.cli('r1', 'sh ip int br');
  if (!brief.includes('192.168.10.1')) failures.push('lab5: brief');
  h.plug('cable1', 0, 'pcA', 'eth0');
  // 다른 네트워크 포트에 꽂으면 통과하면 안 됨
  h.plug('cable1', 1, 'r1', 'Gi0/1');
  h.expectStep('plug-pc-a');
  h.unplug('cable1', 1); h.plug('cable1', 1, 'r1', 'Gi0/0');
  h.plug('cable2', 0, 'pcB', 'eth0'); h.plug('cable2', 1, 'r1', 'Gi0/1');
  const noGateway = h.cmd('pcA', 'ping 192.168.20.10');
  if (!noGateway.includes('일반 오류')) failures.push('lab5: expected general failure');
  h.ip('pcA', '192.168.10.10', '255.255.255.0', '192.168.10.1');
  const oneGateway = h.cmd('pcA', 'ping 192.168.20.10');
  if (!oneGateway.includes('요청 시간이 만료')) failures.push('lab5: expected timeout');
  h.ip('pcB', '192.168.20.10', '255.255.255.0', '192.168.20.1');
  const ok = h.cmd('pcA', 'ping 192.168.20.10');
  if (!ok.includes('TTL=127')) failures.push('lab5: TTL 127');
  const trace = h.cmd('pcA', 'tracert 192.168.20.10');
  if (!trace.includes('192.168.10.1') || !trace.includes('192.168.20.10')) failures.push('lab5: tracert\n' + trace);
});

runLab('lab6-subnetting', h => {
  h.quiz('255.255.255.128'); h.quiz('0~127 과 128~255');
  for (const id of ['pcA', 'pcB', 'pcC', 'pcD']) h.ip(id, h.world.devices[id].ip.address, '255.255.255.128');
  h.quiz('PC B 만');
  h.cmd('pcA', 'ping 192.168.10.20'); h.cmd('pcA', 'ping 192.168.10.130');
  h.ip('pcD', '192.168.10.40', '255.255.255.128');
  h.cmd('pcA', 'ping 192.168.10.40');
});

runLab('lab7-dhcp', h => {
  h.dhcp('pcA');
  h.cmd('pcA', 'ipconfig /all');
  h.expectStep('quiz-gateway');
  h.quiz('192.168.10.1');
  h.dhcp('pcB');
  const apipa = h.cmd('pcB', 'ipconfig');
  if (!apipa.includes('미디어 연결 끊김')) failures.push('lab7: pc b should be disconnected');
  h.plug('cable2', 1, 'sw1', 'Fa0/2');
  if (h.world.devices.pcB.ip.address !== '192.168.10.102') failures.push(`lab7: pc b lease ${h.world.devices.pcB.ip.address}`);
  const binding = h.cli('r1', 'show ip dhcp binding');
  if (!binding.includes('192.168.10.101')) failures.push('lab7: binding');
  h.cmd('pcA', 'ping 192.168.10.102');
  // APIPA: 공유기 연결을 끊고 PC A 를 다시 연결하면 169.254 를 받아야 함
  h.unplug('cable3', 1);
  h.unplug('cable1', 1); h.plug('cable1', 1, 'sw1', 'Fa0/1');
  if (!h.world.devices.pcA.ip.address.startsWith('169.254.')) failures.push(`lab7: apipa ${h.world.devices.pcA.ip.address}`);
});

runLab('lab8-dns', h => {
  h.browse('pcA', 'http://192.168.10.100');
  const fail = h.browse('pcA', 'http://www.netlab.local');
  if (fail.success) failures.push('lab8: name should fail');
  const lookup = h.cmd('pcA', 'nslookup www.netlab.local');
  if (!lookup.includes('timed out')) failures.push('lab8: nslookup timeout');
  h.cmd('pcA', 'ipconfig /all');
  h.quiz('192.168.10.100');
  h.ip('pcA', '192.168.10.10', '255.255.255.0', '', '192.168.10.100');
  h.browse('pcA', 'www.netlab.local');
  const ping = h.cmd('pcA', 'ping www.netlab.local');
  if (!ping.includes('[192.168.10.100]')) failures.push('lab8: ping by name');
});

runLab('lab9-vlan-trunk', h => {
  h.cmd('pcA', 'ping 192.168.10.12');
  for (const line of ['en', 'conf t', 'vlan 10', 'name SALES', 'vlan 20', 'name DEV', 'int fa0/1', 'sw mode acc', 'sw acc vlan 10', 'int fa0/2', 'switchport mode access', 'switchport access vlan 20', 'end']) h.cli('sw1', line);
  h.cli('sw1', 'show vlan brief');
  h.cmd('pcA', 'ping 192.168.10.12');
  h.plug('cable5', 0, 'sw1', 'Fa0/8'); h.plug('cable5', 1, 'sw2', 'Fa0/8');
  for (const line of ['en', 'conf t', 'vlan 10', 'name SALES', 'vlan 20', 'name DEV', 'int fa0/1', 'sw acc vlan 10', 'int fa0/2', 'sw acc vlan 20', 'end']) h.cli('sw2', line);
  h.expectStep('trunk');
  h.cli('sw1', 'conf t'); h.cli('sw1', 'int fa0/8'); h.cli('sw1', 'switchport mode trunk'); h.cli('sw1', 'end');
  h.expectStep('trunk');
  h.cli('sw2', 'conf t'); h.cli('sw2', 'int fa0/8'); h.cli('sw2', 'sw mo t'); h.cli('sw2', 'end');
  const trunk = h.cli('sw1', 'show interfaces trunk');
  if (!trunk.includes('trunking')) failures.push('lab9: trunk show');
  h.cmd('pcA', 'ping 192.168.10.13');
  h.cmd('pcA', 'ping 192.168.10.14');
});

runLab('lab10-static-routing', h => {
  const first = h.cmd('pcA', 'ping 192.168.20.10');
  if (!first.includes('192.168.10.1의 응답: 대상 호스트에 연결할 수 없습니다.')) failures.push('lab10: unreachable\n' + first);
  const table = h.cli('r1', 'show ip route');
  if (!table.includes('C        10.0.12.0/30')) failures.push('lab10: route table\n' + table);
  for (const line of ['en', 'conf t', 'ip route 192.168.20.0 255.255.255.0 10.0.12.2', 'end']) h.cli('r1', line);
  const half = h.cmd('pcA', 'ping 192.168.20.10');
  if (!half.includes('요청 시간이 만료')) failures.push('lab10: half timeout');
  for (const line of ['en', 'conf t', 'ip route 192.168.10.0 255.255.255.0 10.0.12.1', 'end']) h.cli('r2', line);
  const ok = h.cmd('pcA', 'ping 192.168.20.10');
  if (!ok.includes('TTL=126')) failures.push('lab10: TTL 126');
  h.cmd('pcA', 'tracert 192.168.20.10');
  const routerPing = h.cli('r1', 'ping 192.168.20.10');
  if (!routerPing.includes('!!!!!')) failures.push('lab10: router ping\n' + routerPing);
  const run = h.cli('r1', 'show running-config');
  if (!run.includes('ip route 192.168.20.0 255.255.255.0 10.0.12.2')) failures.push('lab10: running-config');
});

runLab('lab11-troubleshooting', h => {
  h.cmd('pcC', 'ping 192.168.10.100'); h.cmd('pcA', 'ping 192.168.10.100'); h.inspect('sw1'); h.cmd('pcC', 'ipconfig');
  const vlans = h.cli('sw1', 'show vlan brief');
  if (!vlans.includes('99   GUEST')) failures.push('lab11: vlan 99 show\n' + vlans);
  for (const line of ['en', 'conf t', 'int fa0/3', 'switchport access vlan 1', 'end']) h.cli('sw1', line);
  h.cmd('pcC', 'ping 192.168.10.100');
  h.browse('pcB', '192.168.10.100'); h.browse('pcB', 'www.netlab.local'); h.cmd('pcB', 'nslookup www.netlab.local');
  h.ip('pcB', '192.168.10.20', '255.255.255.0', '', '192.168.10.100');
  h.browse('pcB', 'www.netlab.local');
});

console.log(failures.length ? `\nFAILURES (${failures.length})\n${failures.join('\n')}` : '\nALL OK');
process.exitCode = failures.length ? 1 : 0;
