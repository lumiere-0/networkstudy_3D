'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const folder = process.argv[2] ?? '..';
const sandbox = vm.createContext({ console });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js', 'freelab.js', 'capture.js', 'linux.js', 'labs-practice.js', 'curriculum.js']) {
  vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), sandbox, { filename: file });
}
const { E, F, P, L, labs, course } = vm.runInContext('({ E: NetEngine, F: FreeLab, P: PacketLab, L: LinuxLab, labs: LAB_DEFINITIONS, course: courseGroups(LAB_DEFINITIONS) })', sandbox);
const orderedIds = course.flatMap(section => section.labs.map(lab => lab.id));
assert.equal(orderedIds[0], 'lab1-cabling');
assert.equal(orderedIds[1], 'lab2-ip-ping');
assert.equal(new Set(orderedIds).size, orderedIds.length);
assert.equal(JSON.stringify([...orderedIds].sort()), JSON.stringify(labs.filter(lab => lab.steps.length).map(lab => lab.id).sort()));

function practice(number) {
  const lab = labs.find(item => item.number === number);
  const start = () => lab.free ? F.createStartWorld(lab.start) : E.startLabWorld(lab);
  const world = start();
  if (lab.packet) P.ensureCapture(world, lab);
  const progress = E.createProgress(world);
  const initialEvents = JSON.stringify(world.events);
  const sessions = {};
  const commit = () => {
    E.refreshNetworkState(world);
    E.advanceProgress(lab, world, progress);
  };
  const step = index => assert.equal(progress.stepIndex, index, lab.id);
  const act = call => (...args) => {
    const result = call(...args);
    commit();
    return result;
  };
  const cmd = act((deviceId, command) => (L.isLinux(world, deviceId) ? L.runCommand(world, deviceId, command)
    : E.runHostCommand(world, deviceId, command)).lines.join('\n'));
  const cli = act((deviceId, ...commands) => {
    sessions[deviceId] ??= E.createCliSession();
    return commands.flatMap(command => E.runCliCommand(world, deviceId, sessions[deviceId], command)).join('\n');
  });
  const quiz = act(option => E.answerQuiz(world, lab.steps[progress.stepIndex], progress.enteredSequence, option));
  const reset = verify => {
    step(lab.steps.length);
    const fresh = start();
    assert.equal(JSON.stringify(fresh.events), initialEvents);
    const freshProgress = E.createProgress(fresh);
    E.advanceProgress(lab, fresh, freshProgress);
    assert.equal(freshProgress.stepIndex, 0);
    verify(fresh);
    console.log(`${lab.id}: negative cases, completion and reset OK`);
  };
  commit();
  step(0);
  return { world, act, cmd, cli, quiz, step, reset };
}

{
  const h = practice(21);
  h.cmd('pc1', 'ipconfig');
  h.cmd('pc2', 'ipconfig');
  h.cmd('pc1', 'ping -n 1 198.51.100.20');
  h.cmd('pc2', 'ping -n 1 198.51.100.20');
  h.step(0);
  h.cmd('pc2', 'ping -n 1 192.168.0.11');
  h.step(1);
  h.act(E.setStaticIp)(h.world, 'pc2', '192.168.0.12', '255.255.255.0', '192.168.0.1');
  h.step(1);
  h.cmd('pc2', 'ping -n 1 198.51.100.20');
  h.reset(world => assert.equal(world.devices.pc2.ip.gateway, '192.168.0.99'));
}
{
  const h = practice(22);
  h.cmd('pcA', 'ipconfig');
  h.cmd('pcB', 'ipconfig');
  h.cmd('pcA', 'ping -n 1 192.168.10.130');
  h.step(0);
  h.cmd('pcB', 'ping -n 1 192.168.10.10');
  h.step(1);
  h.act(E.setStaticIp)(h.world, 'pcB', '192.168.10.130', '255.255.255.0');
  h.cmd('pcB', 'ping -n 1 192.168.10.10');
  h.step(1);
  h.cmd('pcA', 'ping -n 1 192.168.10.130');
  h.reset(world => assert.equal(world.devices.pcB.ip.mask, '255.255.255.128'));
}
{
  const h = practice(23);
  h.cmd('pcB', 'ping -n 1 192.168.10.10');
  h.step(0);
  assert.match(h.cli('sw1', 'show interfaces status'), /Fa0\/2\s+disabled/);
  h.step(1);
  h.cli('sw1', 'enable', 'configure terminal', 'interface Fa0/3', 'no shutdown');
  h.cmd('pcB', 'ping -n 1 192.168.10.10');
  h.step(1);
  h.cli('sw1', 'interface Fa0/2', 'no shutdown');
  assert.match(h.cli('sw1', 'do show interfaces status'), /Fa0\/2\s+connected/);
  h.cmd('pcB', 'ping -n 1 192.168.10.10');
  h.reset(world => assert.equal(E.isPortShutdown(world, 'sw1', 'Fa0/2'), true));
}
{
  const h = practice(24);
  h.cmd('pc1', 'ip route');
  assert.match(h.cmd('pc1', 'ip route get 192.168.0.50'), /192\.168\.0\.50 dev eth0/);
  h.step(0);
  assert.match(h.cmd('pc1', 'ip route get 198.51.100.20'), /via 192\.168\.0\.1 dev eth0/);
  h.step(1);
  assert.equal(h.quiz('프린터만'), false);
  h.step(1);
  assert.equal(h.quiz('외부 웹 서버만'), true);
  h.reset(world => assert.ok(L.isLinux(world, 'pc1')));
}
{
  const h = practice(25);
  const lab = labs.find(item => item.number === 25);
  P.startCapture(h.world, lab);
  assert.match(h.cmd('pc1', 'nslookup old.netlab.local 192.168.0.12'), /Non-existent domain/);
  assert.match(h.cmd('pc1', 'nslookup old.netlab.local 192.168.0.50'), /timed out/);
  h.step(0);
  const dns = h.world.capture.packets.filter(packet => packet.dns);
  assert.equal(dns.length, 3, 'only the DNS server emits a DNS response');
  const response = dns.find(packet => packet.dns.response);
  assert.equal(response.dns.rcode, 3);
  const noAnswer = dns.find(packet => packet.ip.destination === '192.168.0.50');
  P.stopCapture(h.world);
  h.act(P.chooseField)(h.world, noAnswer.number, 'ip.dst');
  h.act(P.chooseField)(h.world, response.number, 'dns.qry.name');
  h.step(0);
  h.act(P.chooseField)(h.world, response.number, 'dns.flags.rcode');
  h.reset(world => assert.equal(world.capture, undefined));
}
{
  const h = practice(26);
  const mac = h.world.devices.printer.mac;
  const oldAddress = h.world.devices.printer.ip.address;
  assert.match(h.cmd('pc1', 'test-print 192.168.0.120'), /받지 못했습니다/);
  h.cmd('printer', 'ipconfig /all');
  h.cli('r1', 'enable', 'configure terminal', 'ip dhcp pool OFFICE');
  assert.match(h.cli('r1', `reservation ${mac} 192.168.0.11`), /사용 중인 주소/);
  h.cli('r1', `reservation ${E.macToCisco(mac)} 192.168.0.120`);
  h.step(0);
  h.cmd('printer', 'ipconfig /renew');
  h.step(1);
  assert.match(h.cmd('pc1', 'test-print 192.168.0.120'), /받았습니다/);
  h.step(1);
  h.cmd('pc2', 'test-print 192.168.0.120');
  h.step(2);
  h.cmd('pc1', 'test-print 192.168.0.120');
  h.step(2);
  h.act(E.restartPrinter)(h.world, 'printer');
  assert.equal(h.world.devices.printer.ip.address, '192.168.0.120');
  h.step(2);
  h.cmd('pc1', 'test-print 192.168.0.120');
  h.reset(world => assert.equal(world.devices.printer.ip.address, oldAddress));
}
{
  const world = F.officeWorld();
  assert.equal(E.browse(world, 'web', '198.51.100.20').success, true);
  F.setWebService(world, 'web', false);
  assert.equal(E.browse(world, 'web', '198.51.100.20').errorCode, 'ERR_CONNECTION_REFUSED');
  assert.equal(E.browse(world, 'pc1', '192.168.0.11').errorCode, 'ERR_CONNECTION_REFUSED');
}
console.log('PRACTICE ALL OK');
