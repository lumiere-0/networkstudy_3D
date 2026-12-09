'use strict';

const OFFICE_MASK = '255.255.255.0';
const OFFICE_WAN_MASK = '255.255.255.252';
const officeCli = (ctx, id, command) => ctx.cliSinceStep([id], [command]);
const officeCable = (api, number, a, aPort, b, bPort) => {
  api.plug(`cable${number}`, 0, a, aPort);
  if (b) api.plug(`cable${number}`, 1, b, bPort);
};
const officeCables = count => makeCables(Array.from({ length: count }, (_, i) => [
  [-1.3 + i * .59, .44], [-1.05 + i * .59, .47],
]));
const officeRouter = (id, x, suffix) => {
  const router = makeRouter(id, `라우터 ${id.toUpperCase()}`, [x, -.25, 0], suffix);
  router.ports.push({ name: 'Gi0/2', label: 'GigabitEthernet 0/2', role: ROUTER_PORT_ROLE });
  return router;
};
const officeTracePort = (ctx, deviceId, portName) => ctx.lastTrace()?.frames.some(frame =>
  frame.kind === 'request' && frame.trail?.some(({ from }) => from.deviceId === deviceId && from.portName === portName));

const officePatch = (id, name, x, ports, suffix) => ({
  ...makeSwitch(id, name, [x, -.35, 0], suffix),
  hostName: id.toUpperCase(),
  description: '두 포트가 내부에서 직접 이어진 패시브 장비입니다. 경로 끝에 있는 활성 장비끼리 연결되어야 링크가 올라옵니다.',
  ports: ports.map(name => ({ name, label: name, role: '패시브 구간의 RJ45 포트' })),
  patchPairs: { [ports[0]]: ports[1], [ports[1]]: ports[0] },
});

const officePatchTopology = {
  id: 'office-patch-panel', deskWidth: 5.1,
  devices: [makePc('A', [-1.75, .05], -1), officePatch('wall', '벽면 포트 W1', -1.14, ['W1', 'BACK'], '52'),
    officePatch('panel', '패치 패널 PP1', 0, ['REAR', 'P1'], '53'), makeSwitch('sw1', '스위치 SW1',  [0, -.35, 1], '51'),
    makePc('B', [1.75, .05], 1)],
  cables: officeCables(4),
  boardLines: ['PC A → W1 → 패치 패널 P1 → SW1 → PC B', '벽 속 배선은 이미 연결되어 있습니다.'],
};

const officeVlanTopology = {
  id: 'office-vlan-gateway', deskWidth: 5.1,
  devices: [makePc('A', [-1.65, 0], -1), makePc('B', [1, 0], 1), makePc('C', [2.02, -.1], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -.28, 0], '54'), makeRouter('r1', '라우터 R1', [0, -.28, 1], '55')],
  cables: officeCables(5),
  boardLines: ['VLAN 10: PC A / R1 Gi0/0', 'VLAN 20: PC B, PC C / R1 Gi0/1'],
};

const officeBackupTopology = {
  id: 'office-backup-route', deskWidth: 5.1,
  devices: [makePc('A', [-1.65, 0], -1), makePc('B', [1.65, 0], 1),
    officeRouter('r1', -.55, '56'), officeRouter('r2', .55, '57')],
  cables: officeCables(4),
  boardLines: ['랜선 3 = 주 회선 Gi0/1, 랜선 4 = 예비 회선 Gi0/2', '지사 192.168.10.0/24 ↔ 본사 192.168.20.0/24'],
};

const officeLabs = [
  {
    id: 'office-patch-panel', topic: '스위치와 링크', level: '기초', topology: officePatchTopology,
    title: '벽면 포트에 꽂았는데 링크가 안 켜져요',
    situation: '새 직원 PC를 W1에 꽂았는데 네트워크가 올라오지 않아요.',
    goal: 'W1과 패치 패널의 경로를 살펴보고 랙의 패치선을 마저 연결하세요.',
    setup(api) {
      api.setIp('pcA', '192.168.10.10', OFFICE_MASK);
      api.setIp('pcB', '192.168.10.20', OFFICE_MASK);
      officeCable(api, 1, 'pcA', 'eth0', 'wall', 'W1');
      officeCable(api, 2, 'wall', 'BACK', 'panel', 'REAR');
      officeCable(api, 3, 'panel', 'P1');
      officeCable(api, 4, 'pcB', 'eth0', 'sw1', 'Fa0/2');
    },
    steps: [
      practiceStep('inspect-circuit', '벽면 포트 W1과 패치 패널 PP1을 확인하고 PC A에서 <code>ping 192.168.10.20</code>을 보내세요.',
        ctx => practiceEvent(ctx, 'inspect', { deviceId: 'wall' }) && practiceEvent(ctx, 'inspect', { deviceId: 'panel' }) && practicePing(ctx, 'pcA', '192.168.10.20', false),
        ['장비 목록에서 W1과 패치 패널을 각각 3D에서 보세요.', 'PP1 P1에 연결된 랜선 3의 반대쪽과 PC A의 링크 상태를 확인하세요.'],
        '랜선 3의 끝 2가 빠져 있어 PC A와 스위치 사이 회로가 열려 있습니다.',
        '벽면 포트와 패치 패널은 신호를 통과시킵니다. 스위치까지 연결되어야 양끝의 활성 장비가 링크를 협상합니다.'),
      practiceStep('patch-to-switch', '랜선 3의 끝 2를 SW1의 빈 포트에 꽂고 PC A에서 같은 Ping을 다시 보내세요.',
        ctx => ctx.peerOf('panel', 'P1')?.deviceId === 'sw1' && ctx.linkUp('pcA', 'eth0') && practicePing(ctx, 'pcA', '192.168.10.20', true),
        ['장비 목록의 랜선 3과 스위치 SW1을 보세요.', '장비 목록에서 <code>PP1 P1</code>에 꽂힌 랜선의 반대쪽과 <code>SW1</code>의 빈 포트를 확인하세요.'],
        'PP1 P1 → 랜선 3 → SW1 Fa0/1을 완성합니다.', '패치선이 연결되면 스위치에서 직원 PC까지 신호가 오갑니다.'),
    ],
    summary: '책상에서 링크가 꺼졌다면 벽면 번호와 랙의 패치 번호를 따라 전체 경로를 점검합니다.',
  },
  {
    id: 'office-dhcp-full', topic: 'DHCP', level: '입문', topology: DHCP_TOPOLOGY,
    title: '새 PC만 DHCP 주소를 못 받아요',
    situation: '기존 PC는 잘 되는데, 새 PC는 자동 IP로 설정해도 사내망에 못 들어와요.',
    goal: '작은 DHCP 풀에 사용 가능한 주소를 확보하고 두 PC가 같은 /29를 받게 하세요.',
    setup(api) {
      classroomSetup(api);
      officeCable(api, 3, 'sw1', 'Fa0/3', 'r1', 'Gi0/0');
      api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.248');
      api.addDhcpPool('r1', { name: 'OFFICE', network: '192.168.10.0', mask: OFFICE_WAN_MASK, defaultRouter: '192.168.10.1' });
      api.setDhcp('pcA');
      api.setDhcp('pcB');
    },
    steps: [
      practiceStep('read-pool', 'R1에서 <code>show ip dhcp pool</code>과 <code>show ip dhcp binding</code>을 실행하고 PC B에서 <code>ipconfig /all</code>을 읽으세요.',
        ctx => officeCli(ctx, 'r1', 'show ip dhcp pool') && officeCli(ctx, 'r1', 'show ip dhcp binding') &&
          ctx.ipOf('pcB').apipa && practiceEvent(ctx, 'ipconfig', { deviceId: 'pcB', option: 'all' }),
        ['<code>R1</code>의 콘솔과 <code>PC B</code>의 명령 프롬프트에서 확인하세요.', '풀 마스크 /30, 빌린 주소 .2, PC B의 169.254 주소를 비교하세요.'],
        '/30에서는 .1이 게이트웨이, .2가 PC A여서 PC B에 줄 주소가 없습니다.',
        '<code>169.254</code>로 시작하는 주소는 DHCP 임대에 실패한 PC가 자동으로 붙인 주소입니다.'),
      practiceStep('grow-pool', 'R1의 OFFICE 풀을 라우터 LAN과 같은 <code>192.168.10.0/29</code>로 맞추고 두 PC에서 <code>ipconfig /renew</code>를 실행하세요. PC B에서 게이트웨이에 Ping을 보내세요.',
        ctx => ['pcA', 'pcB'].every(id => ctx.ipOf(id).mode === 'dhcp' && !ctx.ipOf(id).apipa &&
          ctx.ipOf(id).mask === '255.255.255.248' && ctx.ipOf(id).gateway === '192.168.10.1') && practicePing(ctx, 'pcB', '192.168.10.1', true),
        ['R1의 OFFICE 풀과 두 PC의 명령 프롬프트입니다.', 'R1: enable → configure terminal → ip dhcp pool OFFICE → network 192.168.10.0 255.255.255.248 순으로 입력한 뒤 두 PC의 임대를 갱신하세요.'],
        'DHCP 마스크를 /29로 맞추고 PC B에서 ping 192.168.10.1의 응답을 확인합니다.',
        '같은 풀을 쓰는 두 PC가 LAN과 같은 마스크와 게이트웨이를 받았습니다.'),
    ],
    summary: 'DHCP 장애 때 기존 임대와 새 단말을 구분하고 풀 범위와 LAN 마스크를 비교합니다.',
  },
  {
    id: 'office-vlan-gateway', topic: '라우팅', level: '입문', topology: officeVlanTopology,
    title: '같은 VLAN은 통신되는데 다른 VLAN은 안 돼요',
    situation: '개발팀끼리는 Ping이 되는데 영업팀과 서로 통신하지 못해요.',
    goal: 'VLAN 배정과 물리 포트별 게이트웨이를 맞추고 양방향 통신을 확인하세요.',
    setup(api) {
      for (const [index, id] of ['pcA', 'pcB', 'pcC'].entries()) officeCable(api, index + 1, id, 'eth0', 'sw1', `Fa0/${index + 1}`);
      officeCable(api, 4, 'sw1', 'Fa0/4', 'r1', 'Gi0/0');
      officeCable(api, 5, 'sw1', 'Fa0/5', 'r1', 'Gi0/1');
      api.createVlan('sw1', 10, 'SALES');
      api.createVlan('sw1', 20, 'DEV');
      for (const [port, vlan] of [10, 20, 20, 10, 20].entries()) api.setSwitchPort('sw1', `Fa0/${port + 1}`, { accessVlan: vlan });
      api.configureInterface('r1', 'Gi0/0', '192.168.10.1', OFFICE_MASK);
      api.setRouterInterface('r1', 'Gi0/1', { shutdown: false });
      api.setIp('pcA', '192.168.10.10', OFFICE_MASK, { gateway: '192.168.10.1' });
      api.setIp('pcB', '192.168.20.20', OFFICE_MASK, { gateway: '192.168.20.1' });
      api.setIp('pcC', '192.168.20.30', OFFICE_MASK, { gateway: '192.168.20.1' });
    },
    steps: [
      practiceStep('compare-vlans', 'PC B에서 <code>ping 192.168.20.30</code>과 <code>ping 192.168.10.10</code>을 비교하세요. SW1의 <code>show vlan brief</code>와 R1의 <code>show ip interface brief</code>를 확인하세요.',
        ctx => practicePing(ctx, 'pcB', '192.168.20.30', true) && practicePing(ctx, 'pcB', '192.168.10.10', false)
          && officeCli(ctx, 'sw1', 'show vlan brief') && officeCli(ctx, 'r1', 'show ip interface brief'),
        ['SW1 VLAN 표와 R1 인터페이스 표를 확인합니다.', 'SW1 Fa0/5는 VLAN 20이고 R1의 상대 포트 Gi0/1이 어떤 주소를 갖고 있는지 보세요.'],
        'Gi0/1이 VLAN 20에 연결돼 있지만 주소가 없습니다.', '같은 VLAN은 스위치에서 전달하고, 다른 VLAN은 라우터 게이트웨이가 필요합니다.'),
      practiceStep('configure-vlan-gateway', 'R1의 VLAN 20 쪽에 <code>192.168.20.1/24</code>를 적용하고 PC A와 PC B에서 서로 Ping을 보내세요.',
        ctx => ctx.configOfRouterPort('r1', 'Gi0/1').address === '192.168.20.1' && ctx.configOfRouterPort('r1', 'Gi0/1').mask === OFFICE_MASK &&
          practicePing(ctx, 'pcA', '192.168.20.20', true) && practicePing(ctx, 'pcB', '192.168.10.10', true),
        ['R1의 Gi0/1 인터페이스 설정 모드를 사용합니다.', 'enable → configure terminal → interface Gi0/1 → ip address 192.168.20.1 255.255.255.0 순으로 입력합니다.'],
        'VLAN 20 게이트웨이 복구 뒤 두 방향 Ping을 확인합니다.', 'VLAN 사이의 패킷은 각 서브넷의 라우터 포트를 거칩니다.'),
    ],
    summary: '이 사무실은 VLAN마다 라우터 물리 포트와 스위치 액세스 포트를 하나씩 사용합니다.',
  },
  {
    id: 'office-backup-route', topic: '라우팅', level: '중급', topology: officeBackupTopology,
    title: '본사로 가는 주 회선이 끊겼어요',
    situation: '지사에서 본사로 가는 주 회선 점검 중에도 업무가 이어져야 해요.',
    goal: '주·예비 경로를 비교하고 예비 회선이 실제로 패킷을 전달하는지 확인하세요.',
    setup(api) {
      officeCable(api, 1, 'pcA', 'eth0', 'r1', 'Gi0/0');
      officeCable(api, 2, 'pcB', 'eth0', 'r2', 'Gi0/0');
      officeCable(api, 3, 'r1', 'Gi0/1', 'r2', 'Gi0/1');
      officeCable(api, 4, 'r1', 'Gi0/2', 'r2', 'Gi0/2');
      api.setIp('pcA', '192.168.10.10', OFFICE_MASK, { gateway: '192.168.10.1' });
      api.setIp('pcB', '192.168.20.20', OFFICE_MASK, { gateway: '192.168.20.1' });
      for (const [id, side, lan] of [['r1', 1, 10], ['r2', 2, 20]]) {
        api.configureInterface(id, 'Gi0/0', `192.168.${lan}.1`, OFFICE_MASK);
        for (const transit of [1, 2]) api.configureInterface(id, `Gi0/${transit}`, `10.0.${transit}.${side}`, OFFICE_WAN_MASK);
      }
      api.addStaticRoute('r1', '192.168.20.0', OFFICE_MASK, '10.0.1.2');
      api.addStaticRoute('r2', '192.168.10.0', OFFICE_MASK, '10.0.1.1');
      api.addStaticRoute('r2', '192.168.10.0', OFFICE_MASK, '10.0.2.1', 20);
    },
    steps: [
      practiceStep('observe-primary', 'R1에서 <code>show ip route 192.168.20.20</code>을 실행한 뒤 PC A에서 <code>ping 192.168.20.20</code>을 보내고 구성도에서 주 경로를 확인하세요.',
        ctx => officeCli(ctx, 'r1', 'show ip route') && practicePing(ctx, 'pcA', '192.168.20.20', true) &&
          officeTracePort(ctx, 'r1', 'Gi0/1') && ctx.eventsSinceStep('view-diagram').length > 0,
        ['R1 콘솔과 통신 후 구성도 탭을 봅니다.', '다음 홉 10.0.1.2와 랜선 3을 확인하세요.'],
        '주 경로는 Gi0/1과 다음 홉 10.0.1.2를 사용합니다.', '같은 접두사의 경로가 여러 개면 낮은 관리 거리가 우선합니다.'),
      practiceStep('backup-route', 'R1에 관리 거리 20인 예비 경로를 추가하세요. 장비 목록에서 주 회선인 랜선 3을 뽑고, R1의 경로 표와 PC A의 Ping을 다시 확인하세요.',
        ctx => !ctx.linkUp('r1', 'Gi0/1') && ctx.routeFor('r1', '192.168.20.20')?.distance === 20 &&
          ctx.routeFor('r1', '192.168.20.20')?.portName === 'Gi0/2' && officeCli(ctx, 'r1', 'show ip route') &&
          practicePing(ctx, 'pcA', '192.168.20.20', true) && officeTracePort(ctx, 'r1', 'Gi0/2'),
        ['R1 콘솔과 장비 목록의 랜선 3을 보세요.', '<code>R1</code>에서 <code>show ip route 192.168.20.20</code>을 실행해 다음 홉과 경로 우선순위를 비교하세요.'],
        'R1 경로가 거리 20의 Gi0/2로 바뀌고 Ping이 성공합니다.', '주 회선의 직접 연결이 사라지면 그 다음 홉을 사용하는 정적 경로 대신 예비 경로가 선택됩니다.'),
    ],
    summary: '이 실습은 물리 링크 단절에 따른 전환을 다룹니다. 링크가 살아 있는 원격 장애는 별도 감시가 필요합니다.',
  },
  {
    ...officePractice('path-mtu', (world, api) => api.setRouterInterface('r1', 'Gi0/1', { mtu: 1200 })),
    id: 'office-path-mtu', packet: true, topic: 'DNS와 패킷', level: '중급',
    capturePoint: { deviceId: 'pc1', portName: 'eth0' },
    title: '작은 Ping은 되는데 큰 Ping은 안 돼요',
    situation: '외부 서버는 살아 있는데 큰 패킷으로 점검하면 실패해요.',
    goal: '분할 금지 Ping의 크기를 바꿔 보고 캡처에서 ICMP 유형 3, 코드 4와 다음 홉 MTU를 확인하세요.',
    steps: [
      practiceStep('capture-mtu', '직원 PC 1의 eth0에서 캡처를 시작하세요. 직원 PC 1에서 <code>ping -n 1 -f -l 1000 198.51.100.20</code>과 <code>ping -n 1 -f -l 1300 198.51.100.20</code>을 비교합니다. 캡처를 멈추고 분할 필요 패킷에서 <strong>다음 홉 MTU</strong> 필드를 누르세요.',
        ctx => practiceEvent(ctx, 'ping', { deviceId: 'pc1', target: PRACTICE_WEB, size: 1000, dontFragment: true, success: true }) &&
          practiceEvent(ctx, 'ping', { deviceId: 'pc1', target: PRACTICE_WEB, size: 1300, dontFragment: true, reason: 'mtu' }) &&
          !ctx.capture()?.running && practiceEvent(ctx, 'capture-field', { captureId: ctx.capture()?.id, fieldId: 'icmp.mtu', value: 1200 }),
        ['직원 PC 1 명령 프롬프트와 패킷 캡처를 사용합니다.', 'icmp.code == 4 필터를 쓰고 ICMP 상세에서 다음 홉 MTU를 읽으세요. 구성도에는 멈춘 장비 R1과 출구가 표시됩니다.'],
        'R1 Gi0/1의 MTU는 1200입니다. 1300바이트 데이터에 헤더 28바이트가 더해져 전송할 수 없습니다.',
        '분할 금지(DF) 패킷이 출구 MTU를 넘으면 라우터는 요청을 버리고 분할 필요 메시지를 돌려보냅니다.'),
      practiceStep('ping-below-mtu', '헤더 28바이트를 포함해 MTU 1200에 맞는 가장 큰 데이터 크기로 다시 Ping을 보내세요.',
        ctx => practiceEvent(ctx, 'ping', { deviceId: 'pc1', target: PRACTICE_WEB, size: 1172, dontFragment: true, success: true }),
        ['PC 1 명령 프롬프트에서 크기를 조정합니다.', '1200에서 IPv4 헤더 20과 ICMP 헤더 8을 빼세요.'],
        'ping -n 1 -f -l 1172 198.51.100.20', 'IPv4 옵션이 없는 이 실습에서는 데이터 1172바이트가 정확히 MTU 1200에 맞습니다.'),
    ],
    summary: '작은 Ping의 성공은 모든 크기의 패킷이 같은 경로를 통과한다는 뜻이 아닙니다.',
  },
  {
    ...officePractice('local-web', (world, api) => {
      LinuxLab.setupShell(world, 'pc1');
      LinuxLab.setupShell(world, 'web');
      api.setIp('web', '192.168.0.80', OFFICE_MASK, { gateway: '192.168.0.1' });
      const cable = world.cables.cable6;
      api.unplug(cable.id, 0);
      api.plug(cable.id, 0, 'sw1', 'Fa0/4');
      world.devices.web.services.web = { ...world.devices.web.services.web, listenAddress: '127.0.0.1' };
    }),
    id: 'office-local-web', linux: true, topic: '리눅스', level: '입문',
    title: '서버 자신은 웹에 접속하는데 직원 PC는 못 해요',
    situation: '서버에서 웹이 열리는데 직원 PC에서는 연결이 거부돼요.',
    goal: '수신 주소를 진단하고 서버의 내부 IP 192.168.0.80에서도 연결을 받게 하세요.',
    steps: [
      practiceStep('read-listener', '웹 서버에서 <code>curl -I http://127.0.0.1</code>과 <code>ss -ltn</code>을 실행하세요. 직원 PC 1에서는 <code>curl -I http://192.168.0.80</code>을 실행하세요.',
        ctx => practiceEvent(ctx, 'linux', { deviceId: 'web', command: 'curl', target: '127.0.0.1', result: 'ok' }) &&
          practiceEvent(ctx, 'linux', { deviceId: 'web', command: 'ss', webAddress: '127.0.0.1' }) &&
          practiceEvent(ctx, 'linux', { deviceId: 'pc1', command: 'curl', target: '192.168.0.80', result: 'refused' }),
        ['장비 목록에서 서버와 직원 PC 1의 리눅스 터미널을 엽니다.', '서버의 HTTP 200과 PC의 Connection refused를 비교하고 ss의 Local Address:Port를 읽으세요.'],
        'nginx는 동작하지만 127.0.0.1:80에서만 수신합니다.', '<code>127.0.0.1</code>은 서버 내부에서만 접근하는 루프백 주소입니다.'),
      practiceStep('bind-lan', '서버에서 수신 주소를 <code>192.168.0.80</code>으로 설정하고 <code>ss -ltn</code>과 직원 PC의 <code>curl -I</code>로 재확인하세요.',
        ctx => ctx.listenAddress('web') === '192.168.0.80' && practiceEvent(ctx, 'linux', { deviceId: 'web', command: 'ss', webAddress: '192.168.0.80' }) &&
          practiceEvent(ctx, 'linux', { deviceId: 'pc1', command: 'curl', target: '192.168.0.80', result: 'ok' }),
        ['웹 서버의 리눅스 터미널에서 수신 설정을 변경합니다.', '이 앱의 실습용 명령 sudo web-bind 192.168.0.80을 실행하세요.'],
        '서버의 ss에서 192.168.0.80:80을 보고 직원 PC 1에서 HTTP 200을 확인합니다.',
        '서비스가 사내 IP에서 수신해 직원 PC에 응답합니다.'),
    ],
    summary: '서비스가 실행 중이어도 실제로 어느 주소에서 수신하는지 확인해야 합니다.',
  },
];

LAB_DEFINITIONS.push(...officeLabs.map(lab => ({ group: '사무실 업무 실습', terms: [], ...lab })));
