// NAT/PAT (7차 N1~N6) 를 엔진과 콘솔 명령만으로 점검하는 스크립트임
// 사용: node nat_test.js <netlab3d 폴더> [verbose]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const verbose = process.argv[3] === 'verbose';
const failures = [];
const context = vm.createContext({ console, Date });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js', 'freelab.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.FreeLab = FreeLab;', context);
const { LAB_DEFINITIONS, NetEngine: E, FreeLab: F } = context;

const expect = (condition, label) => { if (!condition) failures.push(label); };
const log = text => { if (verbose) console.log(text); };
const cli = (world, deviceId, lines) => {
  const session = E.createCliSession();
  const output = [];
  for (const line of ['enable', ...lines]) output.push(...E.runCliCommand(world, deviceId, session, line));
  log(output.join('\n'));
  return output;
};
const describe = result => `${result.command} ${result.success ? '성공' : `실패 ${result.stop?.code} @${result.stop?.deviceId}`}\n  ${result.frames.map(frame => frame.kind === 'nat' ? `nat(${frame.before}→${frame.after})` : `${frame.kind}${frame.source ? `[${frame.source}>${frame.destination}]` : ''}`).join(' > ')}`;

// N2: NAT 없는 사무실. 요청은 웹 서버까지 가고 응답이 ISP 에서 멈춤
let world = F.createStartWorld('office-no-nat');
let result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
log(describe(result));
expect(!result.success && result.stop.code === 'router-no-route' && result.stop.deviceId === 'isp' && result.stop.direction === 'reply', 'N2 reply stops at ISP');
expect(result.stop.evidence.some(line => line.includes('사설 주소')), 'N2 evidence mentions private address');
expect(result.frames.some(frame => frame.kind === 'icmp-echo' && frame.to === 'web'), 'N2 request reached web server');
expect(E.runHostCommand(world, 'pc1', 'ping 198.51.100.20').lines.join('\n').includes('요청 시간이 만료'), 'N2 PC ping times out');

// N6: inside, outside 를 반대로 넣으면 변환이 안 됨
cli(world, 'r1', ['configure terminal', 'access-list 1 permit 192.168.0.0 0.0.0.255', 'ip nat inside source list 1 interface g0/1 overload', 'interface g0/0', 'ip nat outside', 'interface g0/1', 'ip nat inside', 'end']);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
expect(!result.success && result.stop.deviceId === 'isp' && !result.frames.some(frame => frame.kind === 'nat'), 'N6 swapped roles: no translation');
// N6: ACL 범위가 틀리면 변환이 안 됨
cli(world, 'r1', ['configure terminal', 'interface g0/0', 'ip nat inside', 'interface g0/1', 'ip nat outside', 'exit', 'no access-list 1', 'access-list 1 permit 192.168.1.0 0.0.0.255', 'end']);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
expect(!result.success && result.stop.deviceId === 'isp' && !result.frames.some(frame => frame.kind === 'nat'), 'N6 wrong ACL: no translation');

// N1: ACL 을 고치면 PAT 로 ping, 웹 모두 성공
cli(world, 'r1', ['configure terminal', 'no access-list 1', 'access-list 1 permit 192.168.0.0 0.0.0.255', 'end']);
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
log(describe(result));
expect(result.success, 'N1 ping ok with PAT');
const natFrames = result.frames.filter(frame => frame.kind === 'nat');
expect(natFrames.length === 2 && natFrames[0].before === '192.168.0.11:1' && natFrames[0].after === '203.0.113.10:1' && natFrames[1].direction === 'in', 'N5 nat frames out and in');
// N5: 공유기 바깥 구간의 데이터 프레임은 바뀐 주소를 씀
expect(result.frames.some(frame => frame.kind === 'icmp-echo' && frame.to === 'web' && frame.source === '203.0.113.10'), 'N5 frame shows translated source');
expect(result.frames.some(frame => frame.kind === 'icmp-echo' && frame.to === 'r1' && frame.source === '192.168.0.11'), 'N5 frame shows private source inside');
result = E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
expect(result.success, 'N1 web ok with PAT');
expect(E.runHostCommand(world, 'pc1', 'ping 198.51.100.20').lines.join('\n').includes('198.51.100.20의 응답: 바이트=32 시간<1ms TTL=126'), 'N1 PC ping command replies');
expect(E.browse(world, 'pc1', 'http://198.51.100.20').success, 'N1 PC browser ok');

// N3: 변환 표. PC2 도 같은 ICMP 번호를 쓰므로 바깥 포트가 달라짐
cli(world, 'r1', ['clear ip nat translation *']);
E.traceConnection(world, 'pc1', '198.51.100.20', 'ping');
E.traceConnection(world, 'pc2', '198.51.100.20', 'ping');
result = E.traceConnection(world, 'pc2', '198.51.100.20', 'ping');
expect(result.success, 'N3 pc2 ping ok');
let table = cli(world, 'r1', ['show ip nat translations']).join('\n');
expect(/icmp\s+203\.0\.113\.10:1\s+192\.168\.0\.11:1/.test(table) && /icmp\s+203\.0\.113\.10:2\s+192\.168\.0\.12:1/.test(table), 'N3 two PCs get different global ports');
const translations = world.devices.r1.routerConfig.nat.translations;
expect(translations.length === 2, `N3 reused entry for second pc2 ping (${translations.length})`);
E.traceConnection(world, 'pc1', '198.51.100.20', 'web');
expect(translations.some(entry => entry.protocol === 'tcp' && entry.outsidePort === 80), 'N3 tcp entry with port 80');
const running = cli(world, 'r1', ['show running-config']).join('\n');
expect(running.includes(' ip nat inside') && running.includes('ip nat inside source list 1 interface GigabitEthernet0/1 overload') && running.includes('access-list 1 permit 192.168.0.0 0.0.0.255'), 'running-config NAT lines');
expect(cli(world, 'r1', ['show access-lists']).join('\n').includes('10 permit 192.168.0.0, wildcard bits 0.0.0.255'), 'show access-lists');
expect(cli(world, 'r1', ['configure terminal', 'ip nat inside source list 1 interface g0/1']).join('\n').includes('overload'), 'missing overload hint');

// tracert 는 NAT 뒤에서도 끝까지 나옴
const tracert = E.runHostCommand(world, 'pc1', 'tracert 198.51.100.20').lines.join('\n');
log(tracert);
expect(tracert.includes('203.0.113.1') && tracert.includes('추적을 완료'), 'tracert through NAT');

// N4: 정적 NAT. 프린터 자리 서버에 웹을 켜고 바깥 주소 203.0.113.20 으로 공개
F.setWebService(world, 'printer', true);
result = E.traceConnection(world, 'web', '203.0.113.20', 'web');
expect(!result.success && result.stop.code === 'arp-no-reply' && result.stop.deviceId === 'isp', 'N4 before static: nobody answers ARP');
cli(world, 'r1', ['configure terminal', 'ip nat inside source static 192.168.0.50 203.0.113.20', 'end']);
result = E.traceConnection(world, 'web', '203.0.113.20', 'web');
log(describe(result));
expect(result.success && result.responderId === 'printer', 'N4 outside reaches inside server via static NAT');
expect(cli(world, 'r1', ['show ip nat translations']).join('\n').includes('203.0.113.20'), 'N4 static line in table');
// 정적 NAT 장비가 밖으로 나갈 때도 같은 바깥 주소를 씀
result = E.traceConnection(world, 'printer', '198.51.100.20', 'ping');
expect(result.success && result.frames.some(frame => frame.kind === 'nat' && frame.after.startsWith('203.0.113.20')), 'N4 static outbound');

// 사무실 복제(N7): PAT 가 들어 있고 ISP 에 사설 경로가 없음
world = F.officeWorld();
expect(!world.devices.isp.routerConfig.staticRoutes.length, 'N7 ISP has no private route');
expect(E.traceConnection(world, 'pc2', '198.51.100.20', 'web').success, 'N7 office web works via PAT');
// 저장, 되돌리기 뒤에도 NAT 설정이 남음
const saved = F.saveWorld(world, [], 'nat');
const restored = F.restoreSave(F.emptyWorld(), saved.saves[0]);
expect(restored.ok && restored.world.devices.r1.routerConfig.nat.overload?.interface === 'Gi0/1' && restored.world.devices.r1.routerConfig.interfaces['Gi0/0'].natRole === 'inside', 'N7 NAT survives save and restore');
// 폼 함수로 PAT 끄기
F.setPat(world, 'r1', '', '', '');
expect(!E.traceConnection(world, 'pc1', '198.51.100.20', 'ping').success, 'PAT off via form breaks reply');

// N8: NAT 시연 예제를 화면 버튼, 콘솔과 같은 함수로 끝까지 진행
const lab = LAB_DEFINITIONS.find(item => item.id === 'free-demo-nat');
world = F.createStartWorld(lab.start);
const progress = E.createProgress(world);
const commit = () => { E.refreshNetworkState(world); E.advanceProgress(lab, world, progress); };
const stepId = () => lab.steps[progress.stepIndex]?.id ?? 'done';
const at = (id, label) => expect(stepId() === id, `demo ${label}: expected ${id}, at ${stepId()}`);
const viewFrame = (trace, predicate) => {
  const frame = trace.frames.find(predicate);
  E.recordEvent(world, 'free-trace-view', { index: trace.frames.indexOf(frame), frameKind: frame.kind, code: frame.kind === 'stop' ? frame.code : undefined });
  commit();
};
const console1 = E.createCliSession();
const type = lines => { for (const line of lines) E.runCliCommand(world, 'r1', console1, line); commit(); };
at('nat-broken', 'start');
let trace = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping'); commit();
at('nat-view-stop', 'after failed ping');
viewFrame(trace, frame => frame.kind === 'stop');
at('nat-roles', 'after viewing stop');
type(['enable', 'conf t', 'interface g0/0', 'ip nat inside', 'interface g0/1']);
at('nat-roles', 'half roles');
type(['ip nat outside', 'end']);
at('nat-overload', 'after roles');
type(['conf t', 'access-list 1 permit 192.168.0.0 0.0.0.255', 'ip nat inside source list 1 interface g0/1 overload', 'end']);
at('nat-ping-ok', 'after overload');
trace = E.traceConnection(world, 'pc1', '198.51.100.20', 'ping'); commit();
at('nat-view-step', 'after ping ok');
viewFrame(trace, frame => frame.kind === 'nat');
at('nat-second-pc', 'after nat view');
E.traceConnection(world, 'pc2', '198.51.100.20', 'ping'); commit();
at('nat-table', 'after pc2');
type(['show ip nat translations']);
expect(progress.stepIndex === lab.steps.length, `NAT demo finished (${progress.stepIndex}/${lab.steps.length})`);

if (failures.length) {
  console.log(`FAIL ${failures.length}`);
  failures.forEach(item => console.log(` - ${item}`));
  process.exit(1);
}
console.log('NAT ALL OK');
