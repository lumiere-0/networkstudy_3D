// 실습 12~20 을 따라 하기, 복습 모드 모두 엔진만으로 끝까지 진행해 보는 점검 스크립트임
// 사용: node walkthrough_ccna.js <netlab3d 폴더> [출력 보여 줄 실습 번호]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const showNumber = Number(process.argv[3] ?? 0);
const failures = [];
const context = vm.createContext({ console: { ...console, assert: (condition, label) => { if (!condition) failures.push(`self-check: ${label}`); } } });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.reviewLabOf = reviewLabOf;', context);
const { LAB_DEFINITIONS, NetEngine: E, reviewLabOf } = context;

function runLab(number, review, actions) {
  const base = LAB_DEFINITIONS.find(item => item.number === number);
  const lab = review ? reviewLabOf(base) : base;
  const name = `lab${number}${review ? ' 복습' : ''}`;
  const world = E.startLabWorld(lab);
  const progress = E.createProgress(world);
  const sessions = {};
  const commit = () => { E.refreshNetworkState(world); E.advanceProgress(lab, world, progress); };
  const show = (label, text) => { if (showNumber === number) console.log(`--- ${name} ${label}\n${text}`); };
  const h = {
    world, progress,
    cmd(deviceId, text) { const result = E.runHostCommand(world, deviceId, text); commit(); show(`${deviceId}> ${text}`, result.lines.join('\n')); return result.lines.join('\n'); },
    cli(deviceId, text) { sessions[deviceId] ??= E.createCliSession(); const lines = E.runCliCommand(world, deviceId, sessions[deviceId], text); commit(); show(`${deviceId}# ${text}`, lines.join('\n')); return lines.join('\n'); },
    clis(deviceId, texts) { for (const text of texts) h.cli(deviceId, text); },
    plug(cableId, endIndex, deviceId, portName) { const r = E.plugCable(world, cableId, endIndex, deviceId, portName); if (!r.ok) throw new Error(r.message); commit(); },
    unplug(cableId, endIndex) { E.unplugCable(world, cableId, endIndex); commit(); },
    ip(deviceId, address, mask, gateway = '', dns = '') { E.setStaticIp(world, deviceId, address, mask, gateway, dns); commit(); },
    inspect(deviceId) { E.recordEvent(world, 'inspect', { deviceId }); commit(); },
    view() { E.recordEvent(world, 'view-diagram', E.diagramViewDetail(world)); commit(); return E.diagramViewDetail(world); },
    docPort(linkId, endIndex, portName) { E.setDocumentedPort(world, linkId, endIndex, portName); commit(); },
    channel(apId, channel) { E.setApChannel(world, apId, channel); commit(); },
    quiz(optionText) { const step = lab.steps[progress.stepIndex]; const ok = E.answerQuiz(world, step, progress.enteredSequence, optionText); commit(); return ok; },
    answer() { return h.quiz(lab.steps[progress.stepIndex].quiz.answer); },
    wrong() {
      const step = lab.steps[progress.stepIndex];
      const before = progress.stepIndex;
      h.quiz(step.quiz.options.find(option => option !== step.quiz.answer));
      if (!step.quiz.acceptAny && progress.stepIndex !== before) failures.push(`${name}/${step.id}: wrong answer advanced`);
    },
    step: () => lab.steps[progress.stepIndex]?.id ?? 'DONE',
    expect(id) { if (h.step() !== id) failures.push(`${name}: expected step ${id}, got ${h.step()}`); },
    assert(condition, label) { if (!condition) failures.push(`${name}: ${label}`); },
  };
  commit();
  try {
    actions(h);
  } catch (error) {
    failures.push(`${name}: threw ${error.stack}`);
  }
  for (const step of lab.steps) {
    for (const value of [step.instruction, step.explanation, step.answer, ...step.hints]) {
      try { E.resolveText(value, world, progress.enteredSequence); } catch (error) { failures.push(`${name}/${step.id}: text error ${error.message}`); }
    }
  }
  const status = progress.stepIndex >= lab.steps.length ? 'DONE' : `stuck at ${h.step()} (${progress.stepIndex + 1}/${lab.steps.length})`;
  console.log(`${name}: ${status}`);
  if (status !== 'DONE') failures.push(`${name}: ${status}`);
}

/* 12 CDP, LLDP */
runLab(12, false, h => {
  h.cmd('pcA', 'ping 192.168.10.20');
  h.view();
  h.cmd('pcA', 'ping 192.168.10.20');
  h.expect('where-first'); h.wrong(); h.answer();
  const cdp = h.cli('sw1', 'show cdp neighbors');
  h.assert(/SW2\s+Fas 0\/6\s+.*Fas 0\/3/.test(cdp), 'cdp line SW2 Fas 0/6 ... Fas 0/3');
  h.answer(); h.answer();
  h.expect('fix-doc');
  h.docPort('uplink', 0, 'Fa0/6'); h.docPort('uplink', 1, 'Fa0/3');
  h.clis('sw1', ['enable', 'conf t', 'int fa0/1', 'no shutdown', 'end']);
  h.cmd('pcA', 'ping 192.168.10.20');
  h.expect('lldp');
  h.assert(h.cli('sw1', 'show lldp neighbors').includes('not enabled'), 'lldp off by default');
  h.clis('sw1', ['conf t', 'lldp run', 'end']);
  h.clis('sw2', ['enable', 'conf t', 'lldp run', 'end']);
  h.cli('sw1', 'show lldp neighbors');
});
runLab(12, true, h => {
  h.view();
  h.assert(!h.cli('sw1', 'show cdp neighbors').includes('SW2'), 'sw2 cdp off hides SW2');
  h.clis('sw1', ['enable', 'conf t', 'lldp run', 'end']);
  h.clis('sw2', ['enable', 'conf t', 'lldp run', 'end']);
  const lldp = h.cli('sw1', 'show lldp neighbors');
  h.assert(lldp.includes('Fa0/8') && lldp.includes('Fa0/5'), 'lldp shows Fa0/8 Fa0/5');
  h.docPort('uplink', 0, 'Fa0/8'); h.docPort('uplink', 1, 'Fa0/5');
  h.cmd('pcA', 'ping 192.168.10.20');
});

/* 13 속도, 듀플렉스 */
runLab(13, false, h => {
  h.cmd('pcA', 'ping -n 10 192.168.10.100');
  h.cli('sw1', 'show interfaces fa0/8');
  h.cmd('pcA', 'ping -n 20 192.168.10.100');
  h.expect('where-first'); h.answer();
  const one = h.cli('sw1', 'show interfaces fa0/8');
  const two = h.cli('sw2', 'show interfaces fa0/8');
  h.assert(/Full-duplex/.test(one) && /Half-duplex/.test(two), 'sw1 full, sw2 half');
  h.wrong(); h.answer(); h.answer();
  h.expect('fix');
  h.clis('sw1', ['enable', 'conf t', 'int fa0/8', 'speed auto', 'duplex auto', 'end']);
  h.cli('sw1', 'clear counters'); h.cli('sw2', 'enable'); h.cli('sw2', 'clear counters');
  h.cmd('pcA', 'ping -n 20 192.168.10.100');
  h.expect('verify-counters');
  h.cli('sw1', 'show interfaces fa0/8'); h.cli('sw2', 'show interfaces fa0/8');
});
runLab(13, true, h => {
  h.cmd('pcA', 'ping 192.168.10.100');
  h.cli('sw1', 'show interfaces status'); h.cli('sw2', 'show interfaces status');
  h.clis('sw1', ['enable', 'conf t', 'int fa0/8', 'speed auto', 'duplex auto', 'end']);
  h.clis('sw2', ['enable', 'conf t', 'int fa0/8', 'speed auto', 'duplex auto', 'end']);
  h.cmd('pcA', 'ping -n 10 192.168.10.100');
});

/* 14 PoE */
runLab(14, false, h => {
  h.cli('sw1', 'show power inline');
  h.inspect('ap2');
  h.assert(!h.world.devices.ap2.powered, 'ap2 unpowered on sw1');
  h.answer();
  const out = h.cli('sw1', 'show power inline');
  h.assert(out.includes('power-deny'), 'power-deny shown');
  h.answer();
  h.unplug('cable2', 1); h.plug('cable2', 1, 'sw2', 'Fa0/2');
  h.cli('sw2', 'show power inline');
});
runLab(14, true, h => {
  h.inspect('ap2');
  h.cli('sw2', 'show power inline');
  h.answer();
  h.clis('sw2', ['enable', 'conf t', 'int fa0/3', 'power inline auto', 'end']);
  h.cli('sw2', 'show power inline');
});

/* 15 ARP */
runLab(15, false, h => {
  h.quiz('PC B 만 있다');
  h.cmd('pcA', 'arp -a');
  h.cmd('pcA', 'ping 192.168.10.20');
  const first = h.view();
  h.assert(first.traceKinds.includes('arp-request') && first.traceKinds.includes('arp-reply'), 'first ping has arp');
  h.cmd('pcA', 'arp -a');
  h.answer();
  h.cmd('pcA', 'ping 192.168.10.20');
  const second = h.view();
  h.assert(!second.traceKinds.includes('arp-request'), 'second ping no arp');
  h.wrong(); h.answer();
  h.answer();
  h.cmd('pcA', 'ping 192.168.20.100');
  const table = h.cmd('pcA', 'arp -a');
  h.assert(table.includes('192.168.10.1 ') && !table.includes('192.168.20.100'), 'arp has gateway not server');
  h.answer();
  h.assert(h.cli('r1', 'show ip arp').includes('192.168.20.100'), 'router learned server');
});
runLab(15, true, h => {
  h.cmd('pcA', 'ping 192.168.20.100');
  const view = h.view();
  h.assert(view.unansweredArp, 'unanswered arp visible');
  h.answer();
  h.ip('pcA', '192.168.10.10', '255.255.255.0', '192.168.10.1');
  h.cmd('pcA', 'ping 192.168.20.100');
});

/* 16 STP */
runLab(16, false, h => {
  h.cmd('pcA', 'ping 192.168.10.20');
  h.answer();
  const stp = h.cli('sw3', 'show spanning-tree');
  h.assert(/Fa0\/7\s+Altn BLK/.test(stp), 'sw3 Fa0/7 Altn BLK');
  h.answer(); h.answer(); h.answer();
  h.unplug('cable4', 1);
  h.assert(/Fa0\/7\s+Root FWD/.test(h.cli('sw3', 'show spanning-tree')), 'failover root fwd');
  h.cmd('pcA', 'ping 192.168.10.20');
  h.plug('cable4', 1, 'sw3', 'Fa0/8');
});
runLab(16, true, h => {
  h.cli('sw1', 'show spanning-tree');
  h.answer();
  h.clis('sw1', ['enable', 'conf t', 'spanning-tree vlan 1 root primary', 'end']);
  h.assert(h.cli('sw1', 'show spanning-tree').includes('This bridge is the root'), 'sw1 root');
  h.cmd('pcA', 'ping 192.168.10.20');
});

/* 17 LACP */
runLab(17, false, h => {
  h.cmd('pcA', 'ping 192.168.10.20');
  h.assert(/Fa0\/8\s+Altn BLK/.test(h.cli('sw2', 'show spanning-tree')), 'sw2 Fa0/8 blocked');
  h.answer();
  h.clis('sw1', ['enable', 'conf t', 'interface range fa0/7 - 8', 'channel-group 1 mode active', 'end']);
  h.expect('config-sw2');
  h.clis('sw2', ['enable', 'conf t', 'interface range fa0/7 - 8', 'channel-group 1 mode active', 'end']);
  h.assert(/Po1\(SU\)\s+LACP\s+Fa0\/7\(P\)\s+Fa0\/8\(P\)/.test(h.cli('sw1', 'show etherchannel summary')), 'Po1 SU P P');
  h.assert(/Po1\s+Root FWD/.test(h.cli('sw2', 'show spanning-tree')), 'Po1 root fwd');
  h.unplug('cable3', 1);
  h.cmd('pcA', 'ping 192.168.10.20');
});
runLab(17, true, h => {
  h.assert(h.cli('sw1', 'show etherchannel summary').includes('Fa0/7(I)'), 'passive passive I');
  h.answer();
  h.clis('sw1', ['enable', 'conf t', 'interface range fa0/7 - 8', 'channel-group 1 mode active', 'end']);
  h.cli('sw1', 'show etherchannel summary');
  h.cmd('pcA', 'ping 192.168.10.20');
});

/* 18 최장 일치 */
runLab(18, false, h => {
  h.cmd('pcA', 'ping 10.20.30.50'); h.cmd('pcA', 'ping 10.20.40.50');
  h.cli('r1', 'show ip route');
  h.answer(); h.answer();
  h.assert(h.cmd('pcA', 'tracert 10.20.30.50').includes('10.0.13.2'), 'tracert .30 via R3');
  h.assert(h.cmd('pcA', 'tracert 10.20.40.50').includes('10.0.12.2'), 'tracert .40 via R2');
  h.assert(h.cli('r1', 'show ip route 10.20.30.50').includes('10.20.30.0/24'), 'route entry /24');
  h.answer();
  h.cmd('pcA', 'ping 10.20.30.50');
  h.cli('r1', 'show ip route');
  h.cmd('pcA', 'tracert 10.20.30.50');
  h.answer();
  h.clis('r1', ['enable', 'conf t', 'ip route 10.20.30.0 255.255.255.0 10.0.13.2', 'end']);
  h.cmd('pcA', 'ping 10.20.30.50'); h.cmd('pcA', 'ping 10.20.40.50');
});
runLab(18, true, h => {
  h.cmd('pcA', 'ping 10.20.40.50');
  h.assert(h.cli('r1', 'show ip route 10.20.40.50').includes('/32'), 'host route chosen');
  h.answer();
  h.clis('r1', ['enable', 'conf t', 'no ip route 10.20.40.50 255.255.255.255 10.0.13.2', 'end']);
  h.cmd('pcA', 'ping 10.20.40.50');
});

/* 19 무선 채널 */
runLab(19, false, h => {
  h.cmd('pcA', 'ping -n 10 192.168.10.1');
  h.cmd('pcA', 'ping -n 20 192.168.10.1');
  h.answer();
  h.cmd('pcA', 'netsh wlan show networks mode=bssid');
  h.answer(); h.answer();
  h.channel('ap1', 11);
  h.cmd('pcA', 'ping -n 20 192.168.10.1');
});
runLab(19, true, h => {
  h.cmd('pcA', 'ping -n 20 192.168.10.1');
  h.inspect('ap1');
  h.channel('ap1', 6);
  h.assert(h.step() === 'r-fix', 'channel 6 not accepted in review');
  h.channel('ap1', 1);
  h.cmd('pcA', 'ping -n 20 192.168.10.1');
});

/* 20 NTP, Syslog */
runLab(20, false, h => {
  h.inspect('srv1');
  const order = h.world.syslog.slice().sort((a, b) => a.deviceTime - b.deviceTime).map(entry => entry.hostName);
  h.assert(order[0] === 'SW1', `misleading order starts with SW1 (${order.join()})`);
  h.answer();
  h.assert(h.cli('sw1', 'show clock').includes('*08:'), 'sw1 clock unsynced and slow');
  h.cli('sw2', 'show clock');
  h.answer();
  h.clis('sw1', ['enable', 'conf t', 'ntp server 192.168.10.100', 'end']);
  h.clis('sw2', ['enable', 'conf t', 'ntp server 192.168.10.100', 'end']);
  h.assert(h.cli('sw1', 'show ntp status').includes('synchronized'), 'ntp status');
  h.clis('sw2', ['conf t', 'int fa0/7', 'shutdown', 'end']);
  h.inspect('srv1');
  const tail = h.world.syslog.slice().sort((a, b) => a.deviceTime - b.deviceTime).filter(entry => entry.message.includes('LINK-')).slice(-2).map(entry => `${entry.hostName}:${entry.message}`);
  h.assert(tail[0].startsWith('SW2') && tail[0].includes('administratively'), `new order SW2 first (${tail.join(' | ')})`);
  h.answer();
  h.clis('sw2', ['conf t', 'int fa0/7', 'no shutdown', 'end']);
});
runLab(20, true, h => {
  h.assert(h.world.devices.sw1.globalConfig.ntpSynced && !h.world.devices.sw2.globalConfig.ntpSynced, 'review start: sw1 synced, sw2 not');
  h.cli('sw2', 'show ntp status');
  h.cli('sw2', 'show ntp associations');
  h.answer();
  h.clis('sw2', ['enable', 'conf t', 'no ntp server 192.168.10.200', 'ntp server 192.168.10.100', 'end']);
  h.cli('sw2', 'show clock');
});

if (failures.length) {
  console.log(`\nFAILURES (${failures.length})`);
  for (const failure of failures) console.log(' -', failure);
  process.exit(1);
}
console.log('\nCCNA ALL OK');
