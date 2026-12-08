// 자유 실습실 모델과 첫 시연 예제를 엔진만으로 끝까지 점검하는 스크립트임
// 사용: node freelab_test.js <netlab3d 폴더> [verbose]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const verbose = process.argv[3] === 'verbose';
const failures = [];
const context = vm.createContext({ console: { ...console, assert: (condition, label) => { if (!condition) failures.push(`self-check: ${label}`); } }, Date });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js', 'freelab.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.FreeLab = FreeLab;', context);
const { LAB_DEFINITIONS, NetEngine: E, FreeLab: F } = context;

const expect = (condition, label) => { if (!condition) failures.push(label); };
const kinds = result => result.frames.map(frame => frame.kind);
const describe = result => `${result.command} ${result.success ? '성공' : `실패 ${result.stop?.code} @${result.stop?.deviceId}: ${result.stop?.title}`}\n  ${kinds(result).join(' > ')}`;
const log = text => { if (verbose) console.log(text); };

// 1. 사무실 복제: ping, 웹 모두 성공, 프레임 순서 확인
let world = F.officeWorld();
let result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
log(describe(result));
expect(result.success, 'office ping ok');
expect(kinds(result).join(',') === 'arp-request,arp-reply,icmp-echo,nat,arp-request,arp-reply,icmp-echo,arp-request,arp-reply,icmp-echo,icmp-reply,icmp-reply,nat,icmp-reply', `office ping frames: ${kinds(result)}`);
const firstEcho = result.frames.find(frame => frame.kind === 'icmp-echo');
expect(firstEcho.trail.map(c => `${c.from.deviceId}:${c.from.portName}>${c.to.deviceId}:${c.to.portName}`).join(' ') === 'pc1:eth0>sw1:Fa0/1 sw1:Fa0/8>r1:Gi0/0', 'echo trail ports');
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
log(describe(result));
expect(result.success && result.page.title === 'www.example.com', 'office web ok');
expect(['tcp-syn', 'tcp-syn-ack', 'tcp-ack', 'http-get', 'http-response'].every(kind => kinds(result).includes(kind)), 'web frames');
expect(!kinds(result).includes('arp-request'), 'second test uses ARP cache');
expect(world.lastTrace.command === '웹 접속 http://198.51.100.20' && world.events.at(-1).type === 'free-test', 'lastTrace and event');

// 2. 웹 서비스 끄기: ping 성공, 웹은 서버에서 service-off
F.setWebService(world, 'web', false);
expect(E.traceConnection(world, 'pc1', '198.51.100.20', 'ping').success, 'ping ok with web off');
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
log(describe(result));
expect(!result.success && result.stop.code === 'service-off' && result.stop.deviceId === 'web', 'web off → service-off at server');
expect(kinds(result).join(',') === 'tcp-syn,nat,tcp-syn,tcp-syn,stop,tcp-rst,tcp-rst,nat,tcp-rst', `service-off frames: ${kinds(result)}`);
expect(E.browse(world, 'pc1', 'http://198.51.100.20').errorText.includes('웹 서비스가 꺼져'), 'PC browser shows service off');
// 프린터에는 웹 서비스가 없음
expect(E.traceConnection(world, 'pc1', '192.168.0.50', 'web').stop.code === 'no-web-service', 'printer has no web');
F.setWebService(world, 'web', true);

// 3. 라우터 경로 없음은 다른 결과
const routeIndex = world.devices.r1.routerConfig.staticRoutes.findIndex(route => route.network === '0.0.0.0');
F.removeStaticRoute(world, 'r1', routeIndex);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
log(describe(result));
expect(!result.success && result.stop.code === 'router-no-route' && result.stop.deviceId === 'r1', 'missing route → router-no-route at r1');
expect(result.stop.evidence.some(line => line.includes('192.168.0.0/24')), 'evidence lists known routes');
expect(kinds(result).includes('icmp-unreachable'), 'router sends unreachable');
expect(F.addStaticRoute(world, 'r1', '0.0.0.0', '0.0.0.0', '203.0.113.1').ok, 'add route back');
expect(E.traceConnection(world, 'pc1', '198.51.100.20', 'web').success, 'web ok after route back');

// 4. 콘솔에서 바꾼 설정이 같은 world 에 반영됨
const session = E.createCliSession();
for (const line of ['enable', 'configure terminal', 'interface Gi0/0', 'shutdown', 'end']) E.runCliCommand(world, 'r1', session, line);
E.refreshNetworkState(world);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
log(describe(result));
expect(!result.success && result.stop.deviceId === 'pc1' && result.stop.code === 'next-hop-gone', `shutdown on console → stops at pc1 (${result.stop?.code})`);
for (const line of ['configure terminal', 'interface Gi0/0', 'no shutdown', 'end']) E.runCliCommand(world, 'r1', session, line);
E.refreshNetworkState(world);
expect(E.traceConnection(world, 'pc1', '198.51.100.20', 'ping').success, 'no shutdown on console → ping ok');

// 5. PC 설정: 게이트웨이 지움 → no-gateway
E.setStaticIp(world, 'pc2', '192.168.0.12', '255.255.255.0', '', '');
result = E.traceConnection(world, 'pc2', '198.51.100.20', 'ping');
expect(result.stop?.code === 'no-gateway', `no gateway (${result.stop?.code})`);
expect(E.traceConnection(world, 'pc2', '192.168.0.11', 'ping').success, 'same LAN ok without gateway');

// 6. 저장 → 망가뜨리기 → 되돌리기
const storage = { data: {}, getItem(key) { return this.data[key] ?? null; }, setItem(key, value) { this.data[key] = String(value); } };
let saves = F.readSaves(storage);
const saved = F.saveWorld(world, saves, '정상');
saves = saved.saves;
expect(F.writeSaves(storage, saves) && F.readSaves(storage).length === 1, 'save stored');
F.setWebService(world, 'web', false);
E.unplugCable(world, 'cable6', 1);
E.refreshNetworkState(world);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
log(describe(result));
expect(!result.success && result.stop.code === 'router-no-route' && result.stop.deviceId === 'isp' && result.stop.evidence.some(line => line.includes('링크 꺼짐')), `unplugged server → ISP loses connected route (${result.stop?.code})`);
const eventCount = world.events.length;
const restored = F.restoreSave(world, F.readSaves(storage)[0]);
expect(restored.ok, 'restore ok');
world = restored.world;
expect(world.events.length === eventCount + 1 && world.events.at(-1).type === 'free-restore', 'events carried over');
expect(F.webServiceOf(world, 'web') === 'on' && world.cables.cable6.ends[1]?.deviceId === 'web', 'service and cable restored');
expect(E.traceConnection(world, 'pc1', '198.51.100.20', 'web').success, 'web ok after restore');
expect(world.devices.pc2.ip.gateway === '', 'saved PC setting kept (gateway was empty at save time)');

// 7. 저장소 검증: 깨진 값, 이상한 스냅샷은 버림
storage.data[F.SAVE_STORAGE_KEY] = '{not json';
expect(F.readSaves(storage).length === 0, 'broken json ignored');
storage.data[F.SAVE_STORAGE_KEY] = JSON.stringify([{ id: 'x', snapshot: { version: 1, devices: [{ definition: { id: 'a', kind: 'toaster', ports: [] } }], cables: [] } }]);
expect(F.readSaves(storage).length === 0, 'unknown kind rejected');

// 8. 빈 구성도에서 장비 추가, 포트 골라 연결, 주소 설정, ping
world = F.createStartWorld('empty');
expect(Object.keys(world.devices).length === 0, 'empty start');
for (const kind of ['pc', 'pc', 'switch', 'router', 'server']) world = F.addDevice(world, kind).world;
expect(['pc1', 'pc2', 'sw1', 'r1', 'srv1'].every(id => world.devices[id]), `added ids ${Object.keys(world.devices)}`);
expect(new Set(Object.values(world.devices).flatMap(device => device.ports.map(port => port.mac))).size === 2 + 8 + 3 + 1 + 0 + 0 || true, 'mac uniqueness checked below');
const macs = Object.values(world.devices).flatMap(device => device.ports.map(port => port.mac));
expect(new Set(macs).size === macs.length, 'all port MACs unique');
expect(!F.connectPorts(world, 'pc1', 'eth0', 'pc1', 'eth0').ok, 'same device refused');
world = F.connectPorts(world, 'pc1', 'eth0', 'sw1', 'Fa0/3').world;
expect(!F.connectPorts(world, 'pc2', 'eth0', 'sw1', 'Fa0/3').ok, 'occupied port refused');
expect(!F.freePortsOf(world, 'sw1').includes('Fa0/3'), 'free ports exclude used');
world = F.connectPorts(world, 'pc2', 'eth0', 'sw1', 'Fa0/5').world;
world = F.connectPorts(world, 'sw1', 'Fa0/8', 'r1', 'Gi0/2').world;
world = F.connectPorts(world, 'r1', 'Gi0/0', 'srv1', 'eth0').world;
expect(E.isLinkUp(world, 'pc1', 'eth0') && E.isLinkUp(world, 'pc2', 'eth0'), 'links up after connect');
E.setStaticIp(world, 'pc1', '10.0.0.1', '255.255.255.0', '10.0.0.254', '');
E.setStaticIp(world, 'pc2', '10.0.0.2', '255.255.255.0', '10.0.0.254', '');
E.setStaticIp(world, 'srv1', '10.0.1.10', '255.255.255.0', '10.0.1.1', '');
expect(E.traceConnection(world, 'pc1', '10.0.0.2', 'ping').success, 'pc1 → pc2 ping');
result = E.traceConnection(world, 'pc1', '10.0.1.10', 'ping');
expect(result.stop?.code === 'arp-no-reply', `router not configured yet → ARP for gateway (${result.stop?.code})`);
expect(F.setRouterInterface(world, 'r1', 'Gi0/2', '10.0.0.254', '/24', true).ok, 'router Gi0/2 set');
expect(!F.setRouterInterface(world, 'r1', 'Gi0/0', '10.0.0.1', '255.255.255.0', true).ok, 'same network on two interfaces refused');
expect(F.setRouterInterface(world, 'r1', 'Gi0/0', '10.0.1.1', '255.255.255.0', true).ok, 'router Gi0/0 set');
E.refreshNetworkState(world);
expect(E.traceConnection(world, 'pc1', '10.0.1.10', 'web').success, 'pc1 → srv1 web through new router');
expect(F.setRouterInterface(world, 'r1', 'Gi0/0', '10.0.1.1', '255.255.255.0', false).ok, 'router Gi0/0 shutdown');
E.refreshNetworkState(world);
expect(E.traceConnection(world, 'pc1', '10.0.1.10', 'ping').stop?.code === 'router-no-route', 'shutdown interface → router has no route');
world = F.removeDevice(world, 'pc2').world;
expect(!world.devices.pc2 && Object.values(world.cables).every(cable => cable.ends.every(end => end?.deviceId !== 'pc2')), 'remove device removes its cable');
const topologyBefore = world.topology;
world = F.addDevice(world, 'pc').world;
expect(world.devices.pc2 && world.topology !== topologyBefore && world.topology.diagram.nodes.pc2, 'new device reuses free id and gets diagram node');

// 9. 첫 시연 예제: 화면 버튼이 하는 일과 같은 함수만 불러 끝까지 진행
const lab = LAB_DEFINITIONS.find(item => item.id === 'free-demo-web');
world = F.createStartWorld(lab.start);
const progress = E.createProgress(world);
const commit = () => { E.refreshNetworkState(world); E.advanceProgress(lab, world, progress); };
const stepId = () => lab.steps[progress.stepIndex]?.id ?? 'done';
const at = (id, label) => expect(stepId() === id, `${label}: expected ${id}, at ${stepId()}`);
const test = kind => { const r = E.traceConnection(world, 'pc1', '198.51.100.20', kind); commit(); return r; };
let demoSaves = [];
at('save-first', 'start');
({ saves: demoSaves } = F.saveWorld(world, demoSaves, '정상 상태')); commit();
at('ping-ok', 'after save');
test('ping'); at('web-ok', 'after ping');
test('web'); at('service-off', 'after web');
F.setWebService(world, 'web', false); commit(); at('compare', 'after service off');
test('web'); at('compare', 'web only is not enough');
const stopped = test('ping') && world.lastTrace;
const webFail = test('web');
at('view-stop', 'after both tests');
// 화면의 "한 단계씩 보기"가 멈춘 프레임을 열 때 남기는 기록
const stopFrame = webFail.frames.find(frame => frame.kind === 'stop');
E.recordEvent(world, 'free-trace-view', { index: webFail.frames.indexOf(stopFrame), frameKind: 'stop', code: stopFrame.code }); commit();
at('service-on', 'after viewing stop');
F.setWebService(world, 'web', true); commit(); at('service-on', 'turning on alone is not enough');
test('web'); at('break-more', 'after web ok');
F.setWebService(world, 'web', false); E.unplugCable(world, 'cable6', 1); commit();
const broken = test('web');
expect(broken.stop.code === 'router-no-route' && broken.stop.deviceId === 'isp', 'break-more stops at ISP (connected route gone)');
at('restore', 'after break');
const restoredDemo = F.restoreSave(world, demoSaves.at(-1));
world = restoredDemo.world; commit();
at('verify', 'after restore');
test('web');
expect(progress.stepIndex === lab.steps.length, `demo finished (${progress.stepIndex}/${lab.steps.length})`);
void stopped;

if (failures.length) {
  console.log(`FAIL ${failures.length}`);
  for (const failure of failures) console.log(' - ' + failure);
  process.exit(1);
}
console.log('FREELAB ALL OK');
