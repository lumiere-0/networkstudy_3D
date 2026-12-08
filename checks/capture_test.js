// 패킷 분석 실습실(8차)을 엔진만으로 점검하는 스크립트임: 필터 파서, 캡처 지점별 프레임, 두 실습의 안내 모드와 복습 모드
// 사용: node capture_test.js <netlab3d 폴더> [verbose]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const verbose = process.argv[3] === 'verbose';
const failures = [];
const context = vm.createContext({ console, Date, Math });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js', 'freelab.js', 'capture.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.FreeLab = FreeLab; this.PacketLab = PacketLab; this.reviewLabOf = reviewLabOf;', context);
const { LAB_DEFINITIONS, NetEngine: E, FreeLab: F, PacketLab: P, reviewLabOf } = context;

const expect = (condition, label) => { if (!condition) failures.push(label); };
const log = text => { if (verbose) console.log(text); };
const kinds = world => world.capture.packets.map(packet => packet.kind).join(',');
const listText = world => world.capture.packets.map(packet => { const row = P.rowOf(world.capture, packet); return `${row.number} ${row.time} ${row.source} > ${row.destination} ${row.protocol} ${row.info}`; }).join('\n');
const fieldValue = (world, number, fieldId) => {
  for (const layer of P.layersOf(world, world.capture, P.packetOf(world, number))) {
    const found = layer.fields.find(item => item.id === fieldId);
    if (found) return found.value;
  }
  return undefined;
};

// 1. 표시 필터 파서
const samplePackets = (() => {
  const world = F.createStartWorld('pcap-pair');
  P.startCapture(world, null);
  E.traceConnection(world, 'pc1', '192.168.0.12', 'ping');
  return world;
})();
const shownBy = text => { const compiled = P.compileFilter(text); return compiled.ok ? samplePackets.capture.packets.filter(compiled.test).map(packet => packet.number).join(',') : `ERR ${compiled.error}`; };
expect(shownBy('arp') === '1,2', `filter arp: ${shownBy('arp')}`);
expect(shownBy('icmp') === '3,4', `filter icmp: ${shownBy('icmp')}`);
expect(shownBy('') === '1,2,3,4', 'empty filter shows all');
expect(shownBy('eth.dst == ff:ff:ff:ff:ff:ff') === '1', 'broadcast filter');
expect(shownBy('eth.dst == FF-FF-FF-FF-FF-FF') === '1', 'mac with dashes');
expect(shownBy('ip.addr == 192.168.0.12') === '3,4', 'ip.addr any side');
expect(shownBy('ip.addr == 192.168.0.0/24') === '3,4', 'ip.addr subnet');
expect(shownBy('ip.dst != 192.168.0.12') === '4', 'ip.dst not equal');
expect(shownBy('icmp.type == 8 || arp.opcode == 2') === '2,3', 'or');
expect(shownBy('!(arp) && ip.ttl == 128') === '3,4', 'not and parentheses');
expect(shownBy('not arp and icmp.type eq 0') === '4', 'word operators');
expect(shownBy('tcp.port == 80') === '', 'tcp filter empty here');
for (const bad of ['tcp.port ==', 'tcp.prot == 80', 'arp ==', '(icmp', 'icmp arp', 'ip.addr == 999.1.1.1', 'tcp.port == http']) {
  expect(shownBy(bad).startsWith('ERR'), `bad filter rejected: ${bad}`);
}
log(listText(samplePackets));

// 2. 실습 1 의 패킷 내용: ARP 요청 목적지 MAC, ICMP 목적지 IP, TTL, 순서
let world = samplePackets;
expect(kinds(world) === 'arp-request,arp-reply,icmp-echo,icmp-reply', `pair kinds: ${kinds(world)}`);
expect(fieldValue(world, 1, 'eth.dst') === 'ff:ff:ff:ff:ff:ff' && fieldValue(world, 1, 'arp.dst.proto_ipv4') === '192.168.0.12', 'ARP request fields');
expect(fieldValue(world, 2, 'arp.src.hw_mac') === world.devices.pc2.mac.toLowerCase().replace(/-/g, ':'), 'ARP reply carries PC2 MAC');
expect(fieldValue(world, 3, 'ip.dst') === '192.168.0.12' && fieldValue(world, 3, 'eth.dst') === fieldValue(world, 2, 'arp.src.hw_mac'), 'ICMP uses learned MAC');
expect(fieldValue(world, 4, 'ip.ttl') === 128, 'same-subnet reply TTL 128');
expect(P.rowOf(world.capture, world.capture.packets[0]).time === '0.000000' && Number(P.rowOf(world.capture, world.capture.packets[3]).time) > 0, 'relative time starts at 0');
expect(P.layersOf(world, world.capture, world.capture.packets[0]).map(layer => layer.id).join(',') === 'frame,eth,arp', 'ARP layers only');
expect(P.layersOf(world, world.capture, world.capture.packets[2]).map(layer => layer.id).join(',') === 'frame,eth,ip,icmp', 'ICMP layers');

// 3. 중지 뒤에는 기록 안 함, 시작 전 트래픽도 없음
P.stopCapture(world);
E.traceConnection(world, 'pc1', '192.168.0.12', 'ping');
expect(world.capture.packets.length === 4, 'no packets after stop');
P.startCapture(world, null);
expect(world.capture.packets.length === 0 && world.capture.id === 2, 'new capture is empty');
E.runHostCommand(world, 'pc1', 'ping 192.168.0.12');
expect(kinds(world) === 'icmp-echo,icmp-reply,icmp-echo,icmp-reply,icmp-echo,icmp-reply,icmp-echo,icmp-reply', `terminal ping with cache: ${kinds(world)}`);
const sequences = [1, 3, 5, 7].map(number => fieldValue(world, number, 'icmp.seq'));
expect(sequences.every((value, index) => index === 0 || value === sequences[index - 1] + 1), `ICMP sequence increases by one: ${sequences}`);
expect(fieldValue(world, 2, 'icmp.seq') === sequences[0], 'reply keeps request sequence');
expect(Math.abs(Number(P.rowOf(world.capture, world.capture.packets[2]).time) - 1) < 0.01, 'one second between echoes');

// 4. 캡처 지점에서 실제로 지나간 것만: PC1 eth0 에서는 PC2 와 프린터 사이 ICMP 가 안 보이고 ARP 브로드캐스트는 보임
world = F.officeWorld();
P.startCapture(world, null);
expect(world.capture.point.deviceId === 'pc1' && world.capture.point.portName === 'eth0', 'default point is client PC1 eth0');
E.traceConnection(world, 'pc2', '192.168.0.50', 'ping');
expect(kinds(world) === 'arp-request', `PC1 port sees only broadcast: ${kinds(world)}`);
P.stopCapture(world);
expect(P.setPoint(world, null, 'sw1', 'Fa0/3').ok, 'point change when stopped');
P.startCapture(world, null);
E.traceConnection(world, 'pc2', '192.168.0.50', 'ping');
expect(kinds(world) === 'icmp-echo,icmp-reply', `printer port sees unicast: ${kinds(world)}`);
expect(!P.setPoint(world, null, 'pc1', 'eth0').ok, 'cannot change point while running');
expect(!P.setPoint(world, null, 'r1', 'Gi0/2').ok, 'unplugged port refused');

// 5. 상태 반영: 웹 서비스, 랜선, NAT
world = F.createStartWorld('pcap-web');
P.startCapture(world, null);
const offPage = E.browse(world, 'pc1', 'http://198.51.100.20');
expect(!offPage.success && offPage.errorCode === 'ERR_CONNECTION_REFUSED', 'browser refused');
expect(kinds(world).endsWith('tcp-syn,tcp-rst'), `browser capture SYN then RST: ${kinds(world)}`);
const rst = world.capture.packets.find(packet => packet.kind === 'tcp-rst');
expect(P.rowOf(world.capture, rst).info.includes('[RST, ACK]') && P.rowOf(world.capture, rst).source === '198.51.100.20', 'RST row');
expect(fieldValue(world, rst.number, 'tcp.flags') === 0x14, 'RST flags value');
F.setWebService(world, 'web', true);
P.startCapture(world, null);
E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
expect(kinds(world) === 'tcp-syn,tcp-syn-ack,tcp-ack,http-get,http-response', `web ok kinds: ${kinds(world)}`);
log(listText(world));
expect(fieldValue(world, 5, 'http.response.code') === 200 && fieldValue(world, 4, 'http.request.method') === 'GET', 'HTTP fields');
expect(fieldValue(world, 5, 'ip.ttl') === 126, 'reply TTL after two routers');
expect(P.compileFilter('tcp.flags.syn == 1 && tcp.flags.ack == 0').test(world.capture.packets[0]) && !P.compileFilter('tcp.flags.syn == 1 && tcp.flags.ack == 0').test(world.capture.packets[1]), 'SYN-only filter');
const responseLength = fieldValue(world, 4, 'tcp.len');
expect(fieldValue(world, 5, 'tcp.ack') === 1 + responseLength, 'response Ack = 1 + request length');
// 랜선 뽑기: 새 캡처에 ICMP 도달할 수 없음이 보임 (통신사 라우터가 보냄, 공유기 NAT 를 거쳐 돌아옴)
E.unplugCable(world, 'cable6', 1);
E.refreshNetworkState(world);
P.startCapture(world, null);
E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
expect(kinds(world).endsWith('icmp-echo,icmp-unreachable'), `unplugged server: ${kinds(world)}`);
// NAT 빠진 곳을 서버 쪽에서 캡처하면 출발지가 사설 주소
world = F.createStartWorld('pcap-web:review-nat');
P.setPoint(world, null, 'web', 'eth0');
P.startCapture(world, null);
E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
const atServer = world.capture.packets.find(packet => packet.kind === 'icmp-echo');
expect(atServer && atServer.ip.source === '192.168.0.11', 'server port sees private source when NAT missing');
// 사무실 복제(NAT 있음)는 서버 쪽에서 공인 주소
world = F.officeWorld();
P.setPoint(world, null, 'web', 'eth0');
P.startCapture(world, null);
E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
expect(world.capture.packets.find(packet => packet.kind === 'icmp-echo')?.ip.source === '203.0.113.10', 'server port sees NAT address');

// 6. 실습 진행 도우미 (화면 버튼이 부르는 함수와 같음)
function runLab(lab, start, script) {
  const progressWorld = { world: F.createStartWorld(start) };
  const progress = E.createProgress(progressWorld.world);
  const api = {
    get world() { return progressWorld.world; },
    commit() { E.refreshNetworkState(progressWorld.world); E.advanceProgress(lab, progressWorld.world, progress); },
    step: () => lab.steps[progress.stepIndex]?.id ?? 'done',
    at(id, label) { expect(api.step() === id, `${lab.id} ${label}: expected ${id}, at ${api.step()}`); },
    act(action) { action(progressWorld.world); api.commit(); },
    select(kind) { const packet = P.visiblePackets(progressWorld.world).find(item => item.kind === kind); expect(packet, `${lab.id}: visible ${kind}`); if (packet) P.selectPacket(progressWorld.world, packet.number); api.commit(); return packet; },
    field(kind, fieldId, asEvidence = false) { const packet = api.select(kind); if (packet) P.chooseField(progressWorld.world, packet.number, fieldId, asEvidence); api.commit(); },
    filter(text) { const result = P.applyFilter(progressWorld.world, lab, text); expect(result.ok, `${lab.id}: filter ${text}`); api.commit(); },
    progress,
  };
  script(api);
  expect(progress.stepIndex === lab.steps.length, `${lab.id} finished (${progress.stepIndex}/${lab.steps.length}, at ${api.step()})`);
}

const arpLab = LAB_DEFINITIONS.find(lab => lab.id === 'pcap-arp');
runLab(arpLab, arpLab.start, lab => {
  lab.at('cap-start', 'start');
  lab.act(world => E.traceConnection(world, 'pc1', '192.168.0.12', 'ping'));
  lab.at('cap-start', 'ping before capture does not count');
  // 시작 전에 ping 해서 캐시가 찼으므로 지우고 다시 함
  lab.act(world => { E.runHostCommand(world, 'pc1', 'arp -d'); E.runHostCommand(world, 'pc2', 'arp -d'); P.startCapture(world, arpLab); });
  lab.at('cap-ping', 'after start');
  lab.act(world => E.runHostCommand(world, 'pc1', 'ping 192.168.0.12'));
  lab.at('cap-stop', 'after ping');
  lab.act(world => P.stopCapture(world));
  lab.at('arp-filter', 'after stop');
  lab.act(world => P.applyFilter(world, arpLab, 'tcp.port =='));
  lab.at('arp-filter', 'bad filter does not count');
  lab.filter('arp');
  lab.at('arp-dst-mac', 'after arp filter');
  lab.field('arp-request', 'eth.src');
  lab.at('arp-dst-mac', 'wrong field');
  lab.field('arp-request', 'eth.dst');
  lab.at('icmp-dst-ip', 'after eth.dst');
  lab.filter('icmp');
  lab.field('icmp-echo', 'ip.dst');
  lab.at('order', 'after ip.dst');
  lab.filter('');
  ['arp-request', 'arp-reply', 'icmp-echo', 'icmp-reply'].forEach(kind => lab.select(kind));
  lab.at('recapture', 'after order');
  lab.act(world => { P.startCapture(world, arpLab); E.traceConnection(world, 'pc1', '192.168.0.12', 'ping'); });
  lab.at('arp-cache', 'after recapture');
  lab.act(world => E.runHostCommand(world, 'pc1', 'arp -a'));
  const report = E.resolveText(arpLab.report.evidence, lab.world, 0);
  log(report);
  expect(report.includes('eth.dst = ff:ff:ff:ff:ff:ff') && report.includes('ip.dst = 192.168.0.12'), 'report lists observed fields');
});

const arpReview = reviewLabOf(arpLab);
runLab(arpReview, arpReview.start, lab => {
  expect(lab.world.hiddenFault === 'pc2-address', 'arp review fault');
  lab.at('r-capture', 'review start');
  lab.act(world => { P.startCapture(world, arpReview); E.traceConnection(world, 'pc1', '192.168.0.12', 'ping'); });
  lab.at('r-answer', 'review after capture');
  // PC1 쪽 ARP 요청만으로 답하면 원인은 맞아도 증거 부족, 다시 캡처할 곳 안내
  lab.field('arp-request', 'arp.dst.proto_ipv4', true);
  let answer = P.answerCause(lab.world, arpReview, 'pc2-address');
  lab.commit();
  expect(answer.correct && !answer.enough && answer.message.includes('SW1 Fa0/2'), `insufficient evidence advice: ${answer.message}`);
  answer = P.answerCause(lab.world, arpReview, 'pc2-link');
  expect(!answer.correct, 'wrong cause rejected');
  lab.at('r-answer', 'not passed yet');
  lab.act(world => { P.stopCapture(world); P.setPoint(world, arpReview, 'sw1', 'Fa0/2'); P.startCapture(world, arpReview); E.traceConnection(world, 'pc2', '192.168.0.11', 'ping'); });
  lab.field('arp-request', 'arp.src.proto_ipv4', true);
  answer = P.answerCause(lab.world, arpReview, 'pc2-address');
  lab.commit();
  expect(answer.correct && answer.enough, `enough evidence: ${answer.message}`);
});

const webLab = LAB_DEFINITIONS.find(lab => lab.id === 'pcap-web');
runLab(webLab, webLab.start, lab => {
  lab.at('cap-start', 'start');
  lab.act(world => P.startCapture(world, webLab));
  lab.act(world => { E.traceConnection(world, 'pc1', '198.51.100.20', 'ping'); E.traceConnection(world, 'pc1', '198.51.100.20', 'web'); });
  lab.at('cap-stop', 'after traffic');
  lab.act(world => P.stopCapture(world));
  lab.filter('icmp');
  lab.field('icmp-reply', 'ip.src');
  lab.at('tcp-syn', 'after icmp');
  lab.filter('tcp.port == 80');
  lab.select('tcp-syn');
  lab.at('tcp-rst', 'after syn');
  lab.field('tcp-rst', 'tcp.flags');
  lab.at('service-on', 'after rst');
  lab.act(world => F.setWebService(world, 'web', true));
  lab.at('recapture-web', 'after service on');
  lab.act(world => { P.startCapture(world, webLab); E.browse(world, 'pc1', 'http://198.51.100.20'); });
  lab.at('handshake', 'after recapture via browser');
  // 앞 단계에서 걸어 둔 tcp.port == 80 이 그대로 적용돼 있으면 다시 누르지 않아도 인정함
  ['tcp-syn', 'tcp-syn-ack', 'tcp-ack'].forEach(kind => lab.select(kind));
  lab.at('http', 'after handshake');
  lab.filter('http');
  lab.select('http-get');
  lab.field('http-response', 'http.response.code');
  const evidence = E.resolveText(webLab.report.evidence, lab.world, 0);
  const fix = E.resolveText(webLab.report.fix, lab.world, 0);
  log(`${evidence}\n${fix}`);
  expect(evidence.includes('tcp.flags = 0x014 (RST, ACK)') && fix.includes('http.response.code = 200'), 'web report separates observed packets');
});

for (const faultVariant of ['review-off', 'review-nat']) {
  const webReview = { ...reviewLabOf(webLab), start: `pcap-web:${faultVariant}` };
  runLab(webReview, webReview.start, lab => {
    lab.act(world => { P.startCapture(world, webReview); E.traceConnection(world, 'pc1', '198.51.100.20', 'ping'); E.traceConnection(world, 'pc1', '198.51.100.20', 'web'); });
    lab.at('r-answer', `${faultVariant} after capture`);
    if (faultVariant === 'review-off') {
      lab.field('tcp-syn', 'tcp.flags', true);
      let answer = P.answerCause(lab.world, webReview, 'web-service-off');
      expect(answer.correct && !answer.enough, 'SYN alone is not enough');
      lab.field('tcp-rst', 'tcp.flags', true);
      answer = P.answerCause(lab.world, webReview, 'web-service-off');
      lab.commit();
      expect(answer.enough, 'RST evidence enough');
    } else {
      expect(!lab.world.capture.packets.some(packet => packet.kind === 'icmp-reply' || packet.kind === 'tcp-syn-ack'), 'client sees no replies when NAT missing');
      lab.field('icmp-echo', 'ip.src', true);
      let answer = P.answerCause(lab.world, webReview, 'nat-missing');
      expect(answer.correct && !answer.enough && answer.message.includes('R1 Gi0/1'), `client-side evidence not enough: ${answer.message}`);
      answer = P.answerCause(lab.world, webReview, 'server-down');
      expect(!answer.correct, 'absence does not prove server down');
      lab.act(world => { P.stopCapture(world); P.setPoint(world, webReview, 'r1', 'Gi0/1'); P.startCapture(world, webReview); E.traceConnection(world, 'pc1', '198.51.100.20', 'ping'); });
      lab.field('icmp-echo', 'ip.src', true);
      answer = P.answerCause(lab.world, webReview, 'nat-missing');
      lab.commit();
      expect(answer.enough, `outside evidence enough: ${answer.message}`);
    }
  });
}

if (failures.length) {
  console.log(`FAIL ${failures.length}`);
  failures.forEach(item => console.log(` - ${item}`));
  process.exit(1);
}
console.log('CAPTURE ALL OK');
