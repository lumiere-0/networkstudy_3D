'use strict';
// 실습 정의 파일임. 엔진(app.js)은 이 파일의 데이터만 읽어서 실습 목록, 체크리스트, 판정, 3D 장비를 만듦.
// 새 실습을 추가할 때는 LAB_DEFINITIONS 에 객체 하나를 넣고, 필요하면 새 토폴로지(장비 구성)를 정의하면 됨.
//
// 실습 객체 구조
//   topology        : 장비, 포트, 랜선 구성. 3D 배치 좌표(position: [x, z, 층])와 책상 폭(deskWidth)도 여기서 정함
//   setup(api)      : 실습 시작 상태를 만듦 (아래 setup api 참고)
//   steps[]         : 한 번에 하나씩 안내하는 단계 목록
//     check(context): 실제 상태로 완료 여부를 판정함. 사용자가 누른 버튼이 아니라 연결, 설정, 테스트 결과만 봄
//     quiz          : { question, options, answer } 가 있으면 예상 문제 단계가 됨. options, answer 는 함수도 가능함
//     live          : true 면 완료 뒤에도 조건이 깨지면 그 단계로 되돌아감 (예: 랜선을 다시 뽑은 경우)
//     onEnter(api)  : 단계에 들어갈 때 장애 상황을 만드는 용도로 씀
//     hints         : [어디를 볼지, 어떻게 확인할지] 두 단계 힌트
//     answer        : 사용자가 요청할 때만 보여주는 정답
//     explanation   : 단계 완료 뒤 보여주는 "왜 그런지" 설명. 문자열 또는 context 를 받는 함수
//   문자열은 직접 작성한 신뢰된 HTML 로 취급함 (<code>, <strong>, <br> 정도만 사용함)
//
// setup api
//   plug(cableId, endIndex, deviceId, portName), unplug(cableId, endIndex)
//   setIp(deviceId, address, mask, { gateway, dns })        : PC, 서버 수동 IP
//   configureInterface(routerId, portName, address, mask)   : 라우터 인터페이스 IP 설정과 no shutdown
//   addStaticRoute(routerId, network, mask, nextHop)
//   addDhcpPool(routerId, { name, network, mask, defaultRouter, dnsServer })
//   createVlan(switchId, vlanId, name), setSwitchPort(switchId, portName, { mode, accessVlan, shutdown })
//
// context 에서 쓸 수 있는 함수
//   switchPortOf(deviceId), switchLinkOf(deviceId)  : 장비가 링크로 연결된 스위치 포트 (이름, 또는 { deviceId, portName })
//   hasIp(deviceId, address, mask), ipOf(deviceId)  : ipOf 는 { mode, address, mask, gateway, dns, apipa }
//   inSameNetwork(a, b), isUsableHost(deviceId)
//   hostOnRouterNetwork(hostId)                     : 호스트가 자기 네트워크와 같은 라우터 인터페이스에 꽂혔는지
//   switchPortConfig(switchId, portName), vlanExists(switchId, vlanId), linksBetween(deviceIdA, deviceIdB)
//   macOf(deviceId), hasRoute(routerId, address)
//   eventsSinceStep(type), cliSinceStep(deviceIds, commands)

/* ---------- 장비, 랜선 만들기 도우미 ---------- */

const PC_PORT_ROLE = 'PC 의 랜카드(NIC, Network Interface Card) 포트입니다. 랜선으로 스위치나 라우터와 연결합니다. 실제 PC 는 보통 본체 뒷면에 있습니다.';
const SWITCH_PORT_ROLE = '스위치의 FastEthernet 포트입니다. PC 같은 단말(Host)이나 다른 스위치를 연결하는 자리입니다. 처음에는 모든 포트가 VLAN 1 에 있어서 어느 번호에 꽂아도 똑같이 동작합니다.';
const ROUTER_PORT_ROLE = '라우터의 GigabitEthernet 인터페이스(Interface)입니다. 포트마다 서로 다른 네트워크에 속하고, 각자 IP 주소를 가집니다.';

function makePc(letter, position, towerSide) {
  return {
    id: `pc${letter}`,
    kind: 'pc',
    name: `PC ${letter}`,
    hostName: `PC-${letter}`,
    mac: `00-1A-2B-3C-4D-0${letter}`,
    description: '실습용 데스크톱 PC 입니다. 본체 앞면에 랜카드(NIC) 포트가 하나 있습니다.',
    position,
    towerSide,
    ports: [{ name: 'eth0', label: '이더넷 포트 (Ethernet)', role: PC_PORT_ROLE }],
  };
}

function makeServer(id, name, hostName, position, services) {
  return {
    id,
    kind: 'server',
    name,
    hostName,
    mac: '00-1A-2B-3C-4D-64',
    description: '사내 서버입니다. 웹 서버(Web)와 DNS 서버 역할을 함께 합니다. 모니터 대신 앞면 작은 화면에 상태가 보입니다.',
    position,
    services,
    ports: [{ name: 'eth0', label: '이더넷 포트 (Ethernet)', role: '서버의 랜카드 포트입니다. 서버는 주소가 바뀌면 안 되므로 보통 고정 IP 를 씁니다.' }],
  };
}

function makeSwitch(id, name, position, macSuffix) {
  return {
    id,
    kind: 'switch',
    name,
    hostName: name.split(' ').pop(),
    mac: `00-1A-2B-00-00-${macSuffix}`,
    description: '8포트 스위치(Switch)입니다. 같은 네트워크 안의 장비끼리 데이터를 전달합니다. 포트 위 LED 가 켜지면 링크(Link)가 올라온 것입니다. 설정 명령은 장비 콘솔에 입력합니다.',
    position,
    ports: Array.from({ length: 8 }, (_, index) => ({ name: `Fa0/${index + 1}`, label: `FastEthernet 0/${index + 1}`, role: SWITCH_PORT_ROLE })),
  };
}

function makeRouter(id, name, position, macSuffix) {
  return {
    id,
    kind: 'router',
    name,
    hostName: name.split(' ').pop(),
    mac: `00-1A-2B-AA-00-${macSuffix}`,
    description: '라우터(Router)입니다. 서로 다른 네트워크를 이어 줍니다. 포트마다 다른 네트워크의 IP 를 가집니다. 설정 명령은 장비 콘솔에 입력합니다.',
    position,
    ports: ['Gi0/0', 'Gi0/1'].map(portName => ({ name: portName, label: `GigabitEthernet ${portName.slice(2)}`, role: ROUTER_PORT_ROLE })),
  };
}

const CABLE_COLORS = [
  { colorName: '파랑', color: '#2f6fd6' },
  { colorName: '노랑', color: '#e2b11f' },
  { colorName: '초록', color: '#2e9e5b' },
  { colorName: '빨강', color: '#d04a3a' },
  { colorName: '보라', color: '#8a5cc7' },
];

function makeCables(homePairs) {
  return homePairs.map((homes, index) => ({ id: `cable${index + 1}`, name: `랜선 ${index + 1}`, ...CABLE_COLORS[index], homes }));
}

const WEB_AND_DNS_SERVICES = {
  web: {
    title: 'NetLab 사내 포털',
    body: '사내 웹 서버에 접속했습니다. 이 페이지가 보이면 PC 에서 서버까지 통신이 되고, 웹 서비스도 정상입니다.',
  },
  dns: {
    serverName: 'srv1.netlab.local',
    records: { 'www.netlab.local': '192.168.10.100', 'srv1.netlab.local': '192.168.10.100' },
  },
};

/* ---------- 토폴로지 ---------- */

const CLASSROOM_TOPOLOGY = {
  id: 'classroom-basic',
  deskWidth: 3.5,
  boardLines: ['PC A, PC B, 스위치 SW1', '192.168.10.0/24'],
  devices: [makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1), makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01')],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]]]),
};

const ROUTER_TOPOLOGY = {
  id: 'router-basic',
  deskWidth: 3.5,
  boardLines: ['PC A 192.168.10.10/24  ↔  R1  ↔  PC B 192.168.20.10/24'],
  devices: [makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1), makeRouter('r1', '라우터 R1', [0, -0.05, 0], '01')],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]]]),
};

const FOUR_PC_TOPOLOGY = {
  id: 'four-pc',
  deskWidth: 5.1,
  boardLines: ['192.168.10.0/24 을 /25 두 개로', '0 ~ 127  |  128 ~ 255'],
  devices: [
    makePc('A', [-1.95, -0.12], -1), makePc('B', [-0.95, -0.12], -1),
    makePc('C', [0.95, -0.12], 1), makePc('D', [1.95, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'),
  ],
  cables: makeCables([[[-1.6, 0.45], [-1.3, 0.5]], [[-0.7, 0.45], [-0.4, 0.5]], [[0.4, 0.5], [0.7, 0.45]], [[1.3, 0.5], [1.6, 0.45]]]),
};

const DHCP_TOPOLOGY = {
  id: 'dhcp',
  deskWidth: 3.5,
  boardLines: ['공유기 R1 이 DHCP 서버', '192.168.10.0/24, 게이트웨이 192.168.10.1'],
  devices: [
    makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeRouter('r1', '공유기 R1', [0, -0.05, 1], '01'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]], [[-0.1, 0.5], [0.1, 0.5]]]),
};

const DNS_TOPOLOGY = {
  id: 'dns',
  deskWidth: 3.5,
  boardLines: ['www.netlab.local  →  192.168.10.100', 'DNS 서버 = SRV1'],
  devices: [
    makePc('A', [-0.95, -0.12], -1),
    makeServer('srv1', '서버 SRV1', 'SRV1', [1.05, -0.1], WEB_AND_DNS_SERVICES),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]]]),
};

const VLAN_TOPOLOGY = {
  id: 'vlan',
  deskWidth: 5.1,
  boardLines: ['영업(VLAN 10): PC A, PC C', '개발(VLAN 20): PC B, PC D', 'SW1 ↔ SW2 트렁크'],
  devices: [
    makePc('A', [-1.95, -0.12], -1), makePc('B', [-0.95, -0.12], -1),
    makePc('C', [0.95, -0.12], 1), makePc('D', [1.95, -0.12], 1),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'), makeSwitch('sw2', '스위치 SW2', [0, -0.05, 1], '02'),
  ],
  cables: makeCables([[[-1.6, 0.45], [-1.3, 0.5]], [[-0.7, 0.45], [-0.4, 0.5]], [[0.4, 0.5], [0.7, 0.45]], [[1.3, 0.5], [1.6, 0.45]], [[-0.15, 0.5], [0.15, 0.5]]]),
};

const STATIC_ROUTING_TOPOLOGY = {
  id: 'static-routing',
  deskWidth: 3.5,
  boardLines: ['PC A ── R1 ══ R2 ── PC B', '192.168.10.0/24 | 10.0.12.0/30 | 192.168.20.0/24'],
  devices: [
    makePc('A', [-0.95, -0.12], -1), makePc('B', [0.95, -0.12], 1),
    makeRouter('r1', '라우터 R1', [0, -0.05, 0], '01'), makeRouter('r2', '라우터 R2', [0, -0.05, 1], '11'),
  ],
  cables: makeCables([[[-0.55, 0.42], [-0.25, 0.46]], [[0.25, 0.46], [0.55, 0.42]], [[-0.1, 0.5], [0.1, 0.5]]]),
};

const TROUBLESHOOTING_TOPOLOGY = {
  id: 'troubleshooting',
  deskWidth: 5.1,
  boardLines: ['192.168.10.0/24', 'SRV1 192.168.10.100 (웹, DNS)'],
  devices: [
    makePc('A', [-1.95, -0.12], -1), makePc('B', [-0.95, -0.12], -1), makePc('C', [0.95, -0.12], 1),
    makeServer('srv1', '서버 SRV1', 'SRV1', [2.0, -0.1], WEB_AND_DNS_SERVICES),
    makeSwitch('sw1', '스위치 SW1', [0, -0.05, 0], '01'),
  ],
  cables: makeCables([[[-1.6, 0.45], [-1.3, 0.5]], [[-0.7, 0.45], [-0.4, 0.5]], [[0.4, 0.5], [0.7, 0.45]], [[1.3, 0.5], [1.6, 0.45]]]),
};

/* ---------- 판정 도우미 ---------- */

const pingSucceededSinceStep = (context, sourceId, targetAddress) =>
  context.eventsSinceStep('ping').some(event => event.deviceId === sourceId && event.target === targetAddress && event.success);
const pingFailedSinceStep = (context, sourceId, targetAddress) =>
  context.eventsSinceStep('ping').some(event => event.deviceId === sourceId && event.target === targetAddress && !event.success);
const inspectedSinceStep = (context, deviceIds) =>
  context.eventsSinceStep('inspect').some(event => deviceIds.includes(event.deviceId));
const ipconfigSinceStep = (context, deviceId, option = null) =>
  context.eventsSinceStep('ipconfig').some(event => event.deviceId === deviceId && (option === null || event.option === option));
const browsedSinceStep = (context, deviceId, byName, success) =>
  context.eventsSinceStep('browse').some(event => event.deviceId === deviceId && event.byName === byName && event.success === success);
const hasLease = (context, deviceId) => {
  const ip = context.ipOf(deviceId);
  return ip.mode === 'dhcp' && Boolean(ip.address) && !ip.apipa;
};
const accessVlanOf = (context, hostId) => {
  const link = context.switchLinkOf(hostId);
  if (!link) return null;
  const config = context.switchPortConfig(link.deviceId, link.portName);
  return config.mode === 'access' ? config.accessVlan : null;
};

const CLI_BASICS_HINT = '스위치나 라우터의 장비 콘솔에 명령을 입력하세요. 설정은 <code>enable</code> → <code>configure terminal</code> 순서로 들어가서 하고, 끝나면 <code>end</code> 로 나옵니다. 명령은 <code>conf t</code>, <code>sh ip int br</code> 처럼 줄여 써도 됩니다.';

/* ---------- 실습 목록 ---------- */

const LAB_DEFINITIONS = [
  {
    id: 'lab1-cabling',
    number: 1,
    title: '랜선 연결하기',
    situation: '새로 온 직원 PC를 스위치에 연결하고 통신을 확인해주세요.',
    goal: '새 직원의 PC와 검증용 PC를 연결하고, 링크 LED와 Ping 응답으로 통신을 확인합니다.',
    terms: [
      { term: '포트', english: 'Port', meaning: '장비에 랜선을 꽂는 자리입니다.' },
      { term: '랜선', english: 'LAN Cable, UTP', meaning: '장비와 장비를 연결하는 케이블입니다. 양쪽 끝의 플러그를 커넥터(RJ-45)라고 부릅니다.' },
      { term: '링크', english: 'Link', meaning: '랜선 양쪽 장비가 전기 신호를 주고받을 수 있게 연결된 상태입니다. 포트 옆 LED 가 켜지면 링크가 올라온(Link Up) 것입니다.' },
      { term: '스위치', english: 'Switch', meaning: '여러 장비를 하나의 네트워크로 묶어 주는 장비입니다.' },
    ],
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      api.setIp('pcA', '192.168.10.10', '255.255.255.0');
      api.setIp('pcB', '192.168.10.20', '255.255.255.0');
    },
    steps: [
      {
        id: 'plug-pc-a',
        live: true,
        instruction: '랜선 하나로 <strong>PC A</strong> 와 <strong>스위치</strong>를 연결하세요.',
        check: context => context.switchPortOf('pcA') !== null,
        hints: [
          '책상 앞쪽에 놓인 랜선 끝(커넥터), PC A 본체 앞면의 이더넷 포트, 스위치 앞면의 포트 8개를 보세요.',
          '3D 작업대나 장비 목록에서 랜선 양끝과 <code>PC A</code>의 <code>eth0</code>, 스위치의 빈 포트를 확인하세요.',
        ],
        answer: '랜선 1 끝 1 을 PC A eth0 에, 랜선 1 끝 2 를 스위치 Fa0/1 에 꽂습니다. 비어 있는 다른 스위치 포트를 써도 정답입니다.',
        explanation: context =>
          `PC A 는 스위치 <code>${context.switchPortOf('pcA') ?? '(지금은 연결 끊김)'}</code> 포트에 연결됐습니다. 랜선 양쪽 끝이 모두 서로 다른 장비에 꽂혀야 링크가 생기고 양쪽 포트 LED 가 함께 켜집니다.`,
      },
      {
        id: 'plug-pc-b',
        live: true,
        instruction: '남은 랜선으로 <strong>PC B</strong> 와 <strong>스위치</strong>를 연결하세요.',
        check: context => context.switchPortOf('pcB') !== null,
        hints: [
          '아직 책상 위에 놓여 있는 랜선과 PC B 본체 앞면의 이더넷 포트를 보세요.',
          '남은 랜선 끝을 클릭해 PC B 이더넷 포트에 꽂고, 다른 쪽 끝을 스위치의 비어 있는 포트에 꽂습니다. 이미 랜선이 꽂힌 포트에는 꽂을 수 없습니다.',
        ],
        answer: '랜선 2 끝 1 을 PC B eth0 에, 랜선 2 끝 2 를 스위치 Fa0/2 에 꽂습니다. 비어 있는 다른 스위치 포트를 써도 정답입니다.',
        explanation: context =>
          `PC B 는 스위치 <code>${context.switchPortOf('pcB') ?? '(지금은 연결 끊김)'}</code> 포트에 연결됐습니다. 이 스위치는 모든 포트가 같은 네트워크라서 몇 번 포트를 쓰든 결과는 같습니다.`,
      },
      {
        id: 'inspect-switch-leds',
        instruction: '<strong>스위치를 클릭</strong>해 가까이 보고, 두 PC 가 꽂힌 포트의 LED 가 켜졌는지 확인하세요.',
        check: context => inspectedSinceStep(context, ['sw1']),
        hints: [
          '스위치 앞면 포트 바로 위의 작은 LED 를 보세요.',
          '3D 화면에서 스위치 본체를 클릭하거나, "장비 목록" 탭에서 스위치 SW1 의 "3D에서 보기"를 누르면 포트 쪽으로 화면이 다가갑니다. 초록 LED 가 링크가 올라온 포트입니다.',
        ],
        answer: '스위치를 클릭하면 두 PC 가 연결된 포트 두 개의 LED 만 초록색으로 켜져 있습니다.',
        explanation:
          'LED 가 켜진 포트는 반대편 장비와 전기 신호가 오가는 상태입니다. 랜선 한쪽을 뽑으면 양쪽 LED 가 동시에 꺼집니다. 랜선 한쪽을 뽑았다가 같은 포트에 연결하세요.',
      },
      {
        id: 'first-ping',
        instruction: 'PC A의 명령 프롬프트에서 <code>ping 192.168.10.20</code>을 실행하세요.',
        shortcut: { deviceId: 'pcA', label: 'PC A 명령 프롬프트 열기' },
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['위 버튼이나 장비 목록에서 PC A의 명령 프롬프트를 여세요.', 'IP는 미리 들어 있습니다. ping 192.168.10.20을 입력하고 PC B의 응답 줄을 확인하세요.'],
        answer: 'PC A에서 ping 192.168.10.20을 실행해 응답을 받습니다.',
        explanation: '링크 LED로 물리 연결을 확인했고, Ping 응답으로 두 PC가 실제로 통신하는지 확인했습니다.',
      },
    ],
    summary:
      '링크 LED 가 켜졌다는 것은 1계층, 즉 물리 계층(Physical Layer)에서 신호가 오간다는 뜻일 뿐입니다. PC 끼리 실제로 데이터를 주고받으려면 두 PC 가 같은 네트워크의 IP 주소를 가지고 있어야 하고, 그 사실은 LED 로는 알 수 없습니다. 이번에는 미리 설정된 IP로 확인했습니다. 다음 실습에서는 직접 IP를 설정합니다.',
  },
  {
    id: 'lab2-ip-ping',
    number: 2,
    title: 'IP 설정하고 통신 확인하기',
    goal: '두 PC 에 같은 네트워크의 IP 주소를 설정하고, ping 으로 서로 통신되는지 확인합니다.',
    terms: [
      { term: 'IP 주소', english: 'IP Address', meaning: '네트워크에서 장비를 구분하는 주소입니다. 192.168.10.10 처럼 0~255 숫자 4개를 점으로 이어 씁니다.' },
      { term: '서브넷 마스크', english: 'Subnet Mask', meaning: 'IP 주소에서 어디까지가 "네트워크 이름"이고 어디부터가 "장비 번호"인지 나누는 값입니다.' },
      { term: '/24', english: 'Prefix Length', meaning: '앞에서부터 24비트, 즉 숫자 세 칸이 네트워크 부분이라는 뜻이고 255.255.255.0 과 같습니다. 192.168.10.10/24 와 192.168.10.20/24 는 앞 세 칸 192.168.10 이 같으므로 같은 네트워크입니다.' },
      { term: 'ping', english: 'Echo Request / Echo Reply', meaning: '상대에게 확인 신호를 보내고 응답이 돌아오는지 보는 명령입니다.' },
    ],
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.plug('cable2', 1, 'sw1', 'Fa0/2');
    },
    steps: [
      {
        id: 'set-ip-pc-a',
        live: true,
        instruction: '<strong>PC A</strong> 에 IP 주소 <code>192.168.10.10</code>, 서브넷 마스크 <code>255.255.255.0</code> 을 설정하세요.',
        check: context => context.hasIp('pcA', '192.168.10.10', '255.255.255.0'),
        hints: [
          'PC A 의 모니터 화면이나 "장비 목록" 탭의 PC A "IP 설정" 버튼을 보세요.',
          'PC A 모니터를 클릭하면 IP 설정 창이 열립니다. IP 주소 칸에 192.168.10.10, 서브넷 마스크 칸에 255.255.255.0 (또는 /24) 을 입력하고 "적용"을 누르세요.',
        ],
        answer: 'PC A: IP 주소 192.168.10.10, 서브넷 마스크 255.255.255.0',
        explanation:
          '<code>PC A</code>는 <code>192.168.10.0/24</code> 네트워크에 속합니다. 마스크 255.255.255.0 이 "앞 세 칸이 네트워크 이름"이라고 알려 줍니다.',
      },
      {
        id: 'set-ip-pc-b',
        live: true,
        instruction: '<strong>PC B</strong> 에 IP 주소 <code>192.168.10.20</code>, 서브넷 마스크 <code>255.255.255.0</code> 을 설정하세요.',
        check: context => context.hasIp('pcB', '192.168.10.20', '255.255.255.0'),
        hints: [
          'PC B 의 모니터 화면이나 "장비 목록" 탭의 PC B "IP 설정" 버튼을 보세요.',
          'PC B 모니터를 클릭해 IP 설정 창을 열고 192.168.10.20 과 255.255.255.0 을 입력한 뒤 "적용"을 누르세요.',
        ],
        answer: 'PC B: IP 주소 192.168.10.20, 서브넷 마스크 255.255.255.0',
        explanation:
          '두 PC 의 앞 세 칸이 192.168.10 으로 같으므로 같은 네트워크에 있습니다. 같은 네트워크 안의 통신은 스위치를 거쳐 전달됩니다.',
      },
      {
        id: 'ipconfig-pc-a',
        instruction: 'PC A 의 명령 프롬프트에서 <code>ipconfig</code> 를 입력해 내 설정을 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcA'),
        hints: [
          'PC A 창의 "명령 프롬프트" 탭을 보세요.',
          'PC A 창 위쪽에서 "명령 프롬프트"를 누르고 ipconfig 를 입력한 뒤 Enter 를 누릅니다.',
        ],
        answer: 'PC A 명령 프롬프트에 ipconfig 입력',
        explanation:
          '<code>ipconfig</code> 는 내 PC 가 실제로 어떤 IP 와 마스크를 쓰고 있는지 보여 줍니다. 랜선이 빠지면 출력에 미디어 연결 끊김이 표시됩니다.',
      },
      {
        id: 'ping-pc-b',
        instruction: 'PC A 에서 <code>ping 192.168.10.20</code> 을 입력해 PC B 가 응답하는지 확인하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.20'),
        hints: [
          'PC A 의 명령 프롬프트를 보세요.',
          'ping 192.168.10.20 을 입력하고 Enter 를 누릅니다. "192.168.10.20의 응답"이 4번 나오면 성공입니다. 실패하면 랜선과 두 PC 의 IP 설정을 다시 확인하세요.',
        ],
        answer: 'PC A 명령 프롬프트에 ping 192.168.10.20 입력, 응답 4개 수신',
        explanation:
          'PC A 가 보낸 확인 신호(Echo Request)가 스위치를 지나 PC B 에 도착했고, PC B 가 응답(Echo Reply)을 돌려보냈습니다. 손실 0% 면 두 PC 사이 통신이 정상입니다.',
      },
    ],
    summary:
      '같은 네트워크의 IP 를 설정하고 ping 응답을 받았습니다. 정리하면 <strong>링크(LED)</strong>는 선이 이어졌는지, <strong>ipconfig</strong>는 내 설정이 맞는지, <strong>ping</strong>은 상대와 실제로 통신되는지를 확인합니다. 다음 실습에서는 이 세 가지 순서로 고장 난 곳을 찾습니다.',
  },
  {
    id: 'lab3-troubleshooting',
    number: 3,
    title: '연결이 안 되는 이유 찾기',
    goal: '연결이 안 되는 두 가지 상황을 LED, IP 설정, ping 순서로 점검하고 직접 고칩니다.',
    terms: [
      { term: '장애 해결', english: 'Troubleshooting', meaning: '증상을 확인하고, 아래 계층부터 하나씩 점검해 원인을 찾는 과정입니다.' },
      { term: '요청 시간 만료', english: 'Request timed out', meaning: '신호는 보냈지만 응답이 돌아오지 않았다는 뜻입니다.' },
      { term: '일반 오류', english: 'General failure', meaning: '내 PC 가 신호를 보낼 길 자체를 찾지 못했다는 뜻입니다. 랜선이 빠졌거나 대상이 다른 네트워크일 때 볼 수 있습니다.' },
      { term: '미디어 연결 끊김', english: 'Media disconnected', meaning: 'ipconfig 에서 랜선 링크가 없을 때 나오는 표시입니다.' },
    ],
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      // 상황 1: PC B 쪽 랜선의 스위치 쪽 끝이 빠져 있음
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.setIp('pcA', '192.168.10.10', '255.255.255.0');
      api.setIp('pcB', '192.168.10.20', '255.255.255.0');
    },
    steps: [
      {
        id: 'case1-symptom',
        instruction: '<strong>상황 1.</strong> "PC B 와 연결이 안 돼요." PC A 에서 <code>ping 192.168.10.20</code> 을 실행해 증상을 직접 확인하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'PC A 모니터를 클릭하고 "명령 프롬프트"에서 ping 192.168.10.20 을 입력합니다. 응답 없이 실패하는 것을 확인하면 됩니다.'],
        answer: 'PC A 명령 프롬프트에 ping 192.168.10.20 입력, "요청 시간이 만료되었습니다." 확인',
        explanation: '수신 0건. 장비 목록에서 링크 상태를 확인하세요.',
      },
      {
        id: 'case1-check-led',
        instruction: '1단계 점검: <strong>스위치나 PC B 를 클릭</strong>해 PC B 쪽 링크 LED 를 확인하세요.',
        check: context => inspectedSinceStep(context, ['sw1', 'pcB']),
        hints: ['PC B 본체 앞면 포트 옆 LED 와 스위치 포트 위 LED 를 보세요.', '스위치를 클릭해 가까이 보면 켜진 LED 가 하나뿐입니다. PC B 를 클릭하면 PC B 포트 LED 가 꺼져 있고, 랜선이 책상 위에 늘어져 있습니다.'],
        answer: 'PC B 포트 LED 가 꺼져 있음. 랜선 2 의 스위치 쪽 끝이 빠져 있음',
        explanation: 'PC B 의 LED 가 꺼져 있고 랜선 2 의 한쪽 끝이 책상 위에 있습니다. 링크가 없으면 IP 가 아무리 맞아도 통신할 수 없습니다.',
      },
      {
        id: 'case1-fix',
        instruction: '고치기: PC B 랜선의 빠진 끝을 <strong>스위치의 빈 포트</strong>에 다시 꽂으세요.',
        check: context => context.switchPortOf('pcB') !== null,
        hints: ['책상 위에 놓인 노란 랜선 끝을 보세요.', '노란 랜선의 빠진 끝을 클릭해 집고, 스위치의 비어 있는 포트를 클릭하세요.'],
        answer: '랜선 2 끝 2 를 스위치의 빈 포트(예: Fa0/2)에 꽂음',
        explanation: context =>
          `PC B 가 스위치 <code>${context.switchPortOf('pcB') ?? '(연결 끊김)'}</code> 포트에 다시 연결돼 LED 가 켜졌습니다. 고친 뒤에는 반드시 다시 테스트해야 합니다.`,
      },
      {
        id: 'case1-retest',
        instruction: '다시 테스트: PC A 에서 <code>ping 192.168.10.20</code> 을 다시 실행해 응답을 확인하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.10.20 을 다시 입력합니다. 방향키 위(↑)를 누르면 이전 명령을 다시 불러옵니다.'],
        answer: 'PC A 에서 ping 192.168.10.20 성공',
        explanation: '선을 고치자 통신이 돌아왔습니다. 상황 1의 원인은 물리 계층(랜선 빠짐)이었습니다.',
      },
      {
        id: 'case2-symptom',
        onEnter(api) {
          api.setIp('pcB', '192.168.20.20', '255.255.255.0');
        },
        instruction: '<strong>상황 2.</strong> 누군가 PC B 설정을 건드렸습니다. 다시 "연결이 안 돼요." PC A 에서 <code>ping 192.168.10.20</code> 으로 증상을 확인하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.10.20 을 입력하고 실패하는 것을 확인합니다.'],
        answer: 'PC A 에서 ping 192.168.10.20 실패 확인',
        explanation: '또 응답이 없습니다. 같은 순서로 점검합니다. 먼저 링크 LED 입니다.',
      },
      {
        id: 'case2-check-led',
        instruction: '1단계 점검: <strong>스위치를 클릭</strong>해 두 PC 의 링크 LED 를 확인하세요.',
        check: context => inspectedSinceStep(context, ['sw1', 'pcB', 'pcA']),
        hints: ['스위치 포트 위 LED 를 보세요.', '스위치를 클릭하면 두 포트 LED 가 모두 켜져 있습니다. 선은 문제가 아니라는 뜻입니다.'],
        answer: '두 포트 LED 모두 켜짐. 링크 정상',
        explanation: '링크는 정상입니다. 선이 문제가 아니므로 다음은 IP 설정을 봅니다.',
      },
      {
        id: 'case2-ipconfig',
        instruction: '2단계 점검: <strong>PC B</strong> 의 명령 프롬프트에서 <code>ipconfig</code> 로 설정을 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcB'),
        hints: ['PC B 의 명령 프롬프트를 보세요.', '<code>PC B</code>의 명령 프롬프트에서 <code>ipconfig</code>를 입력하고 <code>PC A</code>의 주소와 비교하세요.'],
        answer: 'PC B 의 IP 가 192.168.20.20 으로, PC A(192.168.10.x)와 다른 네트워크임',
        explanation:
          'PC B 의 주소가 192.168.<strong>20</strong>.20 입니다. 마스크가 /24 라서 앞 세 칸이 달라지면 다른 네트워크가 됩니다. 라우터 없이는 다른 네트워크끼리 통신할 수 없습니다.',
      },
      {
        id: 'case2-fix',
        instruction: '고치기: PC B 의 IP 를 PC A 와 <strong>같은 네트워크</strong>(192.168.10.x/24)로 바꾸세요.',
        check: context =>
          context.inSameNetwork('pcA', 'pcB') && context.isUsableHost('pcB') && context.ipOf('pcB').address !== context.ipOf('pcA').address,
        hints: ['PC B 의 IP 설정 창을 보세요.', 'PC B IP 설정에서 IP 주소를 192.168.10.20 으로, 마스크는 255.255.255.0 으로 적용합니다. PC A 와 같은 주소(192.168.10.10)는 쓰면 안 됩니다.'],
        answer: 'PC B: IP 주소 192.168.10.20, 서브넷 마스크 255.255.255.0',
        explanation: context => `PC B 가 <code>${context.ipOf('pcB').address}</code> 로 바뀌어 PC A 와 같은 192.168.10.0/24 네트워크에 들어왔습니다.`,
      },
      {
        id: 'case2-retest',
        instruction: '다시 테스트: PC A 에서 PC B 의 새 주소로 <code>ping</code> 을 실행해 응답을 확인하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', context.ipOf('pcB').address),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'PC B 에 넣은 주소로 ping 합니다. 예: ping 192.168.10.20'],
        answer: 'PC A 에서 ping 192.168.10.20 성공',
        explanation: '설정을 고치자 통신이 돌아왔습니다. 상황 2의 원인은 IP 설정(다른 네트워크)이었습니다.',
      },
    ],
    summary:
      '두 상황 모두 "연결이 안 돼요"라는 같은 증상이었지만 원인은 달랐습니다. <strong>LED(링크) → IP 설정(ipconfig) → ping</strong> 순서로 아래부터 점검하면 원인을 빠르게 좁힐 수 있습니다. 실무에서도 이 순서가 기본입니다.',
  },
  {
    id: 'lab4-mac-table',
    number: 4,
    title: '스위치와 MAC 주소',
    goal: 'PC 끼리 통신하면 스위치가 MAC 주소 테이블에 "어떤 장비가 어느 포트에 있는지"를 배우는 과정을 직접 확인합니다.',
    terms: [
      { term: 'MAC 주소', english: 'MAC Address', meaning: '랜카드마다 정해진 고유 주소입니다. Windows 는 00-1A-2B-3C-4D-0B, 시스코 장비는 001a.2b3c.4d0b 처럼 표기만 다르게 보여 줍니다.' },
      { term: 'MAC 주소 테이블', english: 'MAC Address Table', meaning: '스위치가 "이 MAC 주소는 몇 번 포트 쪽에 있다"를 적어 둔 표입니다.' },
      { term: '학습', english: 'Learning', meaning: '프레임이 들어오면 보낸 쪽 MAC 주소와 들어온 포트를 표에 적는 스위치의 동작입니다.' },
      { term: '콘솔', english: 'Console, CLI', meaning: '스위치나 라우터에 명령을 입력하는 화면입니다. 실제로는 콘솔 케이블을 연결해 접속합니다.' },
    ],
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.plug('cable2', 1, 'sw1', 'Fa0/2');
      api.setIp('pcA', '192.168.10.10', '255.255.255.0');
      api.setIp('pcB', '192.168.10.20', '255.255.255.0');
    },
    steps: [
      {
        id: 'see-mac-pc-b',
        instruction: 'PC B 의 명령 프롬프트에서 <code>ipconfig /all</code> 을 입력해 PC B 의 <strong>물리적 주소(MAC)</strong>를 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcB', 'all'),
        hints: ['PC B 명령 프롬프트의 "물리적 주소" 줄을 보세요.', 'PC B 모니터를 클릭하고 "명령 프롬프트"에서 ipconfig /all 을 입력합니다. ipconfig 와 /all 사이에 띄어쓰기가 있습니다.'],
        answer: 'PC B 의 물리적 주소는 00-1A-2B-3C-4D-0B',
        explanation: 'PC B 의 MAC 주소는 <code>00-1A-2B-3C-4D-0B</code> 입니다. 시스코 스위치 화면에서는 같은 주소가 <code>001a.2b3c.4d0b</code> 로 보입니다.',
      },
      {
        id: 'empty-table',
        instruction: '<strong>스위치 콘솔</strong>을 열고 <code>show mac address-table</code> 을 입력해 표를 보세요. 아직 통신 전이라 비어 있습니다.',
        check: context => context.cliSinceStep(['sw1'], ['show mac address-table']),
        hints: ['스위치 SW1 의 콘솔(CLI) 화면을 보세요.', `${CLI_BASICS_HINT} 이 명령은 <code>enable</code> 없이도 됩니다.`],
        answer: '스위치 클릭 → 콘솔 열기 → <code>show mac address-table</code> 입력',
        explanation: '방금 실습을 시작해서 스위치가 아직 아무 프레임도 받지 못했습니다. 그래서 표가 비어 있습니다.',
      },
      {
        id: 'ping-to-learn',
        instruction: 'PC A 에서 <code>ping 192.168.10.20</code> 으로 PC B 와 통신하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'PC A 명령 프롬프트에서 ping 192.168.10.20 을 입력합니다.'],
        answer: 'PC A 에서 ping 192.168.10.20 성공',
        explanation: 'ping 을 보내기 전에 PC A 는 "192.168.10.20 의 MAC 이 누구냐"는 ARP 요청을 모든 포트로 뿌리고, PC B 가 답합니다. 이때 스위치는 오가는 프레임의 출발지 MAC 을 보고 배웁니다.',
      },
      {
        id: 'table-learned',
        instruction: '스위치 콘솔에서 다시 <code>show mac address-table</code> 을 입력하세요.',
        check: context =>
          context.eventsSinceStep('cli').some(event => event.deviceId === 'sw1' && event.command === 'show mac address-table' && (event.macEntries ?? []).length >= 2),
        hints: ['스위치 콘솔을 보세요.', '스위치 콘솔에서 방향키 위(↑)로 이전 명령을 불러오거나 <code>show mac address-table</code> 을 다시 입력합니다.'],
        answer: '두 PC 의 MAC 이 각각 연결된 포트와 함께 보임',
        explanation: '표에 두 줄이 생겼습니다. 스위치는 <code>PC B</code>로 가는 프레임을 모든 포트에 뿌리지 않고 PC B 가 있는 포트로만 보냅니다.',
      },
      {
        id: 'quiz-port',
        instruction: '표를 보고 답하세요.',
        quiz: {
          question: 'PC B 의 MAC(<code>001a.2b3c.4d0b</code>)은 스위치의 어느 포트에서 학습됐나요?',
          options: context => [...new Set([context.switchPortOf('pcA'), context.switchPortOf('pcB'), 'Fa0/5', 'Fa0/8'].filter(Boolean))].sort(),
          answer: context => context.switchPortOf('pcB'),
        },
        hints: ['스위치 콘솔의 MAC 표에서 001a.2b3c.4d0b 줄의 Ports 칸을 보세요.', 'Ports 칸의 값이 PC B 랜선이 꽂힌 스위치 포트입니다.'],
        answer: context => `${context.switchPortOf('pcB')}`,
        explanation: 'MAC 표의 포트는 그 장비가 실제로 꽂힌 스위치 포트입니다. 스위치는 이 표로 프레임을 어디로 보낼지 정합니다.',
      },
      {
        id: 'move-pc-b',
        instruction: 'PC B 랜선의 <strong>스위치 쪽 끝</strong>을 뽑아서 다른 빈 포트로 옮기세요.',
        // PC B 가 이 단계에서 새로 꽂은 포트에 있고, 그 전에 다른 스위치 포트에서 뽑은 기록이 있어야 함 (PC A 랜선을 옮기면 통과하지 않음)
        check: context => {
          const portName = context.switchPortOf('pcB');
          return portName !== null &&
            context.eventsSinceStep('plug').some(event => event.deviceId === 'sw1' && event.portName === portName) &&
            context.eventsSinceStep('unplug').some(event => event.deviceId === 'sw1' && event.portName !== portName);
        },
        hints: ['스위치에 꽂힌 노란 랜선 커넥터를 보세요.', '스위치에 꽂힌 노란 커넥터를 클릭하면 뽑혀서 손에 들립니다. 그대로 다른 빈 포트를 클릭하세요.'],
        answer: '랜선 2 끝 2 를 Fa0/2 에서 뽑아 Fa0/6 처럼 다른 빈 포트에 꽂음',
        explanation: '링크가 끊기면 스위치는 그 포트에서 배운 MAC 항목을 바로 지웁니다. 새 포트에서는 PC B 가 다시 프레임을 보내야 배웁니다.',
      },
      {
        id: 'relearn',
        instruction: 'PC A 에서 다시 <code>ping 192.168.10.20</code> 을 한 뒤, 스위치에서 <code>show mac address-table</code> 로 PC B 의 MAC 이 <strong>새 포트</strong>에 있는지 확인하세요.',
        check: context =>
          context.eventsSinceStep('cli').some(event =>
            event.deviceId === 'sw1' && event.command === 'show mac address-table' &&
            (event.macEntries ?? []).some(entry => entry.mac === context.macOf('pcB') && entry.portName === context.switchPortOf('pcB'))),
        hints: ['ping 을 먼저 하고 그다음 MAC 표를 보세요.', 'PC A 명령 프롬프트에서 ping 192.168.10.20, 그다음 스위치 콘솔에서 show mac address-table 순서입니다.'],
        answer: context => `PC B 의 MAC 이 ${context.switchPortOf('pcB')} 에 학습됨`,
        explanation: '통신이 다시 일어나자 스위치가 PC B 를 새 포트에서 다시 배웠습니다. 장비를 옮겨 꽂아도 따로 설정할 필요가 없는 이유입니다.',
      },
    ],
    summary:
      '스위치는 들어오는 프레임의 <strong>출발지 MAC</strong>과 <strong>들어온 포트</strong>를 MAC 주소 테이블에 적고, 목적지 MAC 이 표에 있으면 그 포트로만, 없으면 모든 포트로 보냅니다(플러딩, Flooding). 링크가 끊기면 그 포트의 항목은 지워집니다. 실무에서 "이 PC 가 스위치 몇 번 포트에 꽂혀 있지?"를 찾을 때 이 표를 씁니다.',
  },
  {
    id: 'lab5-router-gateway',
    number: 5,
    title: '라우터와 기본 게이트웨이',
    goal: '서로 다른 두 네트워크를 라우터로 연결하고, 각 PC 에 기본 게이트웨이를 설정해 반대편 PC 와 통신합니다.',
    terms: [
      { term: '라우터', english: 'Router', meaning: '서로 다른 네트워크를 이어 주는 장비입니다. 포트(인터페이스)마다 다른 네트워크에 속합니다.' },
      { term: '인터페이스', english: 'Interface', meaning: '라우터의 포트를 부르는 말입니다. 각 인터페이스는 자기 네트워크의 IP 주소를 가집니다.' },
      { term: '기본 게이트웨이', english: 'Default Gateway', meaning: '내 네트워크 밖으로 나가는 패킷을 넘겨줄 라우터 주소입니다. 보통 같은 네트워크에 있는 라우터 인터페이스 주소를 씁니다.' },
      { term: 'tracert', english: 'Trace Route', meaning: '목적지까지 거쳐 가는 라우터를 차례로 보여 주는 명령입니다.' },
    ],
    topology: ROUTER_TOPOLOGY,
    setup(api) {
      api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
      api.configureInterface('r1', 'Gi0/1', '192.168.20.1', '255.255.255.0');
      api.setIp('pcA', '192.168.10.10', '255.255.255.0');
      api.setIp('pcB', '192.168.20.10', '255.255.255.0');
    },
    steps: [
      {
        id: 'router-addresses',
        instruction: '먼저 <strong>라우터 콘솔</strong>에서 <code>show ip interface brief</code> 로 각 인터페이스의 IP 를 확인하세요.',
        check: context => context.cliSinceStep(['r1'], ['show ip interface brief']),
        hints: ['라우터 R1 의 콘솔 화면을 보세요.', `${CLI_BASICS_HINT}`],
        answer: 'Gi0/0 = 192.168.10.1, Gi0/1 = 192.168.20.1',
        explanation: 'Gi0/0 은 192.168.10.0/24 네트워크, Gi0/1 은 192.168.20.0/24 네트워크에 속합니다. PC 는 자기와 같은 네트워크의 인터페이스에 연결해야 합니다.',
      },
      {
        id: 'plug-pc-a',
        live: true,
        instruction: '<strong>PC A</strong>(192.168.10.10) 를 자기 네트워크에 맞는 라우터 인터페이스에 연결하세요.',
        check: context => context.hostOnRouterNetwork('pcA'),
        hints: ['방금 본 인터페이스 주소와 PC A 주소의 앞 세 칸을 비교하세요.', 'PC A 는 192.168.10.x 이므로 192.168.10.1 을 가진 Gi0/0 에 꽂습니다.'],
        answer: '랜선으로 PC A eth0 ↔ R1 Gi0/0',
        explanation: 'PC A 와 R1 Gi0/0 이 같은 192.168.10.0/24 네트워크로 이어졌습니다.',
      },
      {
        id: 'plug-pc-b',
        live: true,
        instruction: '<strong>PC B</strong>(192.168.20.10) 를 자기 네트워크에 맞는 라우터 인터페이스에 연결하세요.',
        check: context => context.hostOnRouterNetwork('pcB'),
        hints: ['PC B 주소와 라우터 인터페이스 주소를 비교하세요.', 'PC B 는 192.168.20.x 이므로 192.168.20.1 을 가진 Gi0/1 에 꽂습니다.'],
        answer: '랜선으로 PC B eth0 ↔ R1 Gi0/1',
        explanation: '라우터의 두 포트에 서로 다른 네트워크가 연결됐습니다.',
      },
      {
        id: 'ping-without-gateway',
        instruction: '<code>PC A</code>에서 <code>ping 192.168.20.10</code>을 실행하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.20.10 을 입력하고 "일반 오류"가 나오는지 봅니다.'],
        answer: 'PING: 전송하지 못했습니다. 일반 오류입니다.',
        explanation: 'PC A 입장에서 192.168.20.10 은 다른 네트워크입니다. 다른 네트워크로 가는 패킷을 누구에게 넘길지 모르기 때문에 아예 보내지 못했습니다.',
      },
      {
        id: 'gateway-pc-a',
        live: true,
        instruction: 'PC A 의 IP 설정에서 <strong>기본 게이트웨이</strong>를 <code>192.168.10.1</code> 로 설정하세요.',
        check: context => context.ipOf('pcA').gateway === '192.168.10.1',
        hints: ['PC A IP 설정 창의 "기본 게이트웨이" 칸을 보세요.', 'IP 주소와 마스크는 그대로 두고 기본 게이트웨이 칸에 192.168.10.1 을 넣고 "적용"을 누릅니다.'],
        answer: 'PC A 기본 게이트웨이 192.168.10.1',
        explanation: '<code>PC A</code>는 다른 네트워크로 가는 패킷을 <code>R1</code>의 <code>192.168.10.1</code>로 전달합니다.',
      },
      {
        id: 'ping-one-gateway',
        instruction: '<code>PC A</code>에서 <code>ping 192.168.20.10</code>을 다시 실행하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['결과 메시지가 "일반 오류"에서 무엇으로 바뀌었는지 보세요.', '<code>ping 192.168.20.10</code> 출력에서 응답 또는 시간 초과를 확인하세요.'],
        answer: '요청 시간이 만료되었습니다.',
        explanation: '요청은 라우터를 지나 PC B 까지 갔습니다. 하지만 PC B 에 게이트웨이가 없어서 응답을 192.168.10.10 으로 돌려보낼 길을 모릅니다. 통신은 <strong>갈 길과 돌아올 길</strong>이 둘 다 있어야 합니다.',
      },
      {
        id: 'gateway-pc-b',
        live: true,
        instruction: 'PC B 의 기본 게이트웨이를 <code>192.168.20.1</code> 로 설정하세요.',
        check: context => context.ipOf('pcB').gateway === '192.168.20.1',
        hints: ['PC B IP 설정 창의 "기본 게이트웨이" 칸을 보세요.', 'PC B 기본 게이트웨이 칸에 192.168.20.1 을 넣고 "적용"을 누릅니다.'],
        answer: 'PC B 기본 게이트웨이 192.168.20.1',
        explanation: '<code>PC B</code>의 응답은 <code>R1</code>을 거쳐 돌아갑니다.',
      },
      {
        id: 'ping-success',
        instruction: 'PC A 에서 <code>ping 192.168.20.10</code> 으로 통신을 확인하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.20.10 을 입력합니다. 응답의 TTL을 같은 네트워크에서 확인한 값 <code>128</code>과 비교하세요.'],
        answer: 'PC A 에서 ping 192.168.20.10 성공',
        explanation: '응답의 TTL 이 127 입니다. 라우터를 하나 지날 때마다 TTL 이 1 씩 줄어듭니다.',
      },
      {
        id: 'tracert',
        instruction: 'PC A 에서 <code>tracert 192.168.20.10</code> 으로 지나가는 경로를 확인하세요.',
        check: context => context.eventsSinceStep('tracert').some(event => event.deviceId === 'pcA' && event.success),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'tracert 192.168.20.10 을 입력합니다. 1번 줄이 게이트웨이, 2번 줄이 목적지입니다.'],
        answer: '1  192.168.10.1, 2  192.168.20.10',
        explanation: '첫 번째로 거친 장비가 기본 게이트웨이(R1)이고, 그다음이 목적지 PC B 입니다.',
      },
    ],
    summary:
      'PC 는 목적지가 <strong>같은 네트워크</strong>면 직접 보내고, <strong>다른 네트워크</strong>면 기본 게이트웨이로 넘깁니다. 게이트웨이가 없으면 아예 보내지 못하고(일반 오류), 상대에게 게이트웨이가 없으면 응답이 돌아오지 못합니다(요청 시간 만료). 실무에서 "인터넷만 안 돼요"의 흔한 원인이 게이트웨이 설정입니다.',
  },
  {
    id: 'lab6-subnetting',
    number: 6,
    title: '서브넷 나누기',
    goal: '192.168.10.0/24 를 /25 두 개로 나누고, 어느 PC 가 같은 네트워크인지 예상한 뒤 통신 결과로 확인합니다.',
    terms: [
      { term: '서브넷', english: 'Subnet', meaning: '큰 네트워크를 작은 네트워크 여러 개로 나눈 것입니다.' },
      { term: '/25', english: 'Prefix Length 25', meaning: '앞 25비트가 네트워크 부분입니다. 마스크로는 255.255.255.128 이고, 마지막 칸 0~127 과 128~255 두 조각으로 나뉩니다.' },
      { term: '네트워크 주소', english: 'Network Address', meaning: '각 조각의 첫 주소(예: .0, .128)입니다. 네트워크 자체를 가리키므로 PC 에 쓰지 않습니다.' },
      { term: '브로드캐스트 주소', english: 'Broadcast Address', meaning: '각 조각의 마지막 주소(예: .127, .255)입니다. 조각 안 모두에게 보낼 때 쓰므로 PC 에 쓰지 않습니다.' },
    ],
    topology: FOUR_PC_TOPOLOGY,
    setup(api) {
      ['A', 'B', 'C', 'D'].forEach((letter, index) => {
        api.plug(`cable${index + 1}`, 0, `pc${letter}`, 'eth0');
        api.plug(`cable${index + 1}`, 1, 'sw1', `Fa0/${index + 1}`);
      });
      api.setIp('pcA', '192.168.10.10', '255.255.255.0');
      api.setIp('pcB', '192.168.10.20', '255.255.255.0');
      api.setIp('pcC', '192.168.10.130', '255.255.255.0');
      api.setIp('pcD', '192.168.10.140', '255.255.255.0');
    },
    steps: [
      {
        id: 'quiz-mask',
        instruction: '계산부터 해 봅니다.',
        quiz: { question: '<code>/25</code>에 해당하는 서브넷 마스크를 고르세요.', options: ['255.255.255.0', '255.255.255.128', '255.255.255.192', '255.255.0.0'], answer: '255.255.255.128' },
        hints: ['<code>/24</code>와 비교해 마지막 옥텟에서 네트워크 비트가 어디까지인지 확인하세요.', '마지막 옥텟에서 최상위 비트의 자릿값을 확인하세요.'],
        answer: '255.255.255.128',
        explanation: '마지막 칸 8비트 중 맨 앞 1비트가 네트워크 부분이 되어 128 이 됩니다. 그래서 255.255.255.128 입니다.',
      },
      {
        id: 'quiz-ranges',
        instruction: '나눠진 범위를 생각해 봅니다.',
        quiz: {
          question: '192.168.10.0/24 를 /25 두 개로 나누면 마지막 칸 범위는?',
          options: ['0~127 과 128~255', '0~63 과 64~127', '0~254 와 255', '1~128 과 129~256'],
          answer: '0~127 과 128~255',
        },
        hints: ['256개 주소를 똑같이 두 조각으로 나눕니다.', '256 ÷ 2 = 128. 첫 조각은 0부터 128개, 둘째 조각은 128부터 128개입니다.'],
        answer: '0~127 과 128~255',
        explanation: '192.168.10.0/25 는 .0~.127(PC 용 .1~.126), 192.168.10.128/25 는 .128~.255(PC 용 .129~.254) 입니다.',
      },
      {
        id: 'set-masks',
        live: true,
        instruction: '네 PC 의 서브넷 마스크를 모두 <code>/25</code> (255.255.255.128) 로 바꾸세요. IP 주소는 그대로 둡니다.',
        check: context => ['pcA', 'pcB', 'pcC', 'pcD'].every(deviceId => context.ipOf(deviceId).mask === '255.255.255.128'),
        hints: ['PC A, B, C, D 각각의 IP 설정 창을 보세요. "장비 목록" 탭에서 차례로 열면 편합니다.', '각 PC IP 설정에서 마스크 칸에 /25 를 입력하고 "적용"을 누릅니다. 네 대 모두 해야 합니다.'],
        answer: '네 PC 모두 서브넷 마스크 255.255.255.128',
        explanation: '<code>PC A (.10)</code>와 <code>PC B (.20)</code>는 192.168.10.0/25, PC C(.130), PC D(.140)는 192.168.10.128/25 에 속합니다.',
      },
      {
        id: 'quiz-predict',
        instruction: '배선도와 IP 설정을 보고 통신 결과를 고르세요.',
        quiz: {
          question: 'PC A(192.168.10.10/25)와 같은 네트워크에 있는 PC 는?',
          options: ['PC B 만', 'PC C 만', 'PC B, PC C, PC D 모두', '아무도 없음'],
          answer: 'PC B 만',
        },
        hints: ['각 PC 주소의 마지막 칸이 0~127 쪽인지 128~255 쪽인지 보세요.', 'PC B 는 20, PC C 는 130, PC D 는 140 입니다.'],
        answer: 'PC B 만',
        explanation: '.10 과 .20 은 0~127 쪽, .130 과 .140 은 128~255 쪽입니다. 같은 스위치에 꽂혀 있어도 네트워크는 둘로 나뉩니다.',
      },
      {
        id: 'ping-same',
        instruction: '예상 확인 1: PC A 에서 <code>ping 192.168.10.20</code> (PC B)',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.20'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.10.20 을 입력합니다.'],
        answer: '성공',
        explanation: '같은 /25 네트워크라서 바로 통신됩니다.',
      },
      {
        id: 'ping-other',
        instruction: '예상 확인 2: PC A 에서 <code>ping 192.168.10.130</code> (PC C)',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.130'),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'ping 192.168.10.130 을 입력하고 실패 메시지를 봅니다.'],
        answer: 'PING: 전송하지 못했습니다. 일반 오류입니다.',
        explanation: 'PC A 는 .130 을 다른 네트워크로 판단합니다. 게이트웨이가 없으니 보내지 못합니다. 선은 같은 스위치에 있어도 결과는 다릅니다.',
      },
      {
        id: 'move-pc-d',
        instruction: 'PC D 를 PC A 와 <strong>같은 네트워크</strong>로 옮기세요. PC D 에 쓸 수 있는 주소를 직접 골라 설정합니다.',
        check: context =>
          context.inSameNetwork('pcA', 'pcD') && context.isUsableHost('pcD') &&
          ['pcA', 'pcB', 'pcC'].every(deviceId => context.ipOf(deviceId).address !== context.ipOf('pcD').address),
        hints: ['<code>PC A</code>의 주소와 마스크를 기준으로 같은 서브넷에서 쓸 수 있는 호스트 주소 범위를 확인하세요.', '.1~.126 중 다른 PC 가 쓰지 않는 주소, 예를 들어 192.168.10.40 과 마스크 255.255.255.128 을 PC D 에 설정합니다.'],
        answer: 'PC D: 192.168.10.40, 255.255.255.128 (1~126 중 겹치지 않는 주소면 정답)',
        explanation: context => `PC D 가 <code>${context.ipOf('pcD').address}/25</code> 로 바뀌어 PC A 와 같은 조각에 들어왔습니다.`,
      },
      {
        id: 'ping-moved',
        instruction: 'PC A 에서 PC D 의 새 주소로 <code>ping</code> 하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', context.ipOf('pcD').address),
        hints: ['PC A 의 명령 프롬프트를 보세요.', 'PC D 에 넣은 주소로 ping 합니다. 예: ping 192.168.10.40'],
        answer: 'PC A 에서 PC D 새 주소로 ping 성공',
        explanation: '주소만 바꿨는데 통신이 됩니다. 어느 네트워크에 속하는지는 선이 아니라 IP 와 마스크가 정합니다.',
      },
    ],
    summary:
      '서브넷 마스크를 늘리면 네트워크가 작게 나뉩니다. /25 는 128개씩 두 조각이고, 각 조각의 첫 주소(네트워크 주소)와 마지막 주소(브로드캐스트 주소)는 PC 에 쓰지 않습니다. 같은 스위치에 있어도 다른 서브넷이면 라우터 없이는 통신하지 못합니다.',
  },
  {
    id: 'lab7-dhcp',
    number: 7,
    title: 'DHCP 로 IP 자동 할당',
    goal: 'PC 를 자동 설정(DHCP)으로 바꾸고, 공유기가 IP, 서브넷 마스크, 기본 게이트웨이를 어떻게 내려주는지 확인합니다.',
    terms: [
      { term: 'DHCP', english: 'Dynamic Host Configuration Protocol', meaning: 'PC 가 켜지면 IP, 마스크, 게이트웨이, DNS 를 서버에게서 자동으로 받는 방식입니다.' },
      { term: '임대', english: 'Lease', meaning: 'DHCP 서버가 주소를 일정 기간 빌려주는 것입니다. 같은 PC 는 보통 같은 주소를 다시 받습니다.' },
      { term: 'APIPA', english: 'Automatic Private IP Addressing', meaning: 'DHCP 서버를 못 찾으면 Windows 가 스스로 붙이는 169.254.x.x 주소입니다. 이 주소가 보이면 "DHCP 를 못 받았다"는 신호입니다.' },
      { term: '공유기', english: 'Home Router', meaning: '가정용 라우터입니다. 보통 DHCP 서버 역할도 함께 합니다.' },
    ],
    topology: DHCP_TOPOLOGY,
    setup(api) {
      api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
      api.addDhcpPool('r1', { name: 'LAB', network: '192.168.10.0', mask: '255.255.255.0', defaultRouter: '192.168.10.1', dnsServer: '192.168.10.1' });
      api.plug('cable3', 0, 'r1', 'Gi0/0');
      api.plug('cable3', 1, 'sw1', 'Fa0/8');
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      // PC B 랜선은 PC 쪽만 꽂혀 있고 스위치 쪽은 빠져 있음
      api.plug('cable2', 0, 'pcB', 'eth0');
    },
    steps: [
      {
        id: 'pc-a-dhcp',
        instruction: 'PC A 의 IP 설정에서 <strong>"자동으로 IP 주소 받기 (DHCP)"</strong>를 선택하고 적용하세요.',
        check: context => hasLease(context, 'pcA'),
        hints: ['PC A IP 설정 창 위쪽의 "IP 받는 방법"을 보세요.', '"자동으로 IP 주소 받기 (DHCP)"를 고르고 "적용"을 누릅니다. 주소를 직접 입력하지 않습니다.'],
        answer: 'PC A: 자동으로 IP 주소 받기 (DHCP)',
        explanation: context => `PC A 가 공유기에게서 <code>${context.ipOf('pcA').address}</code> 를 받았습니다. 직접 입력한 값이 하나도 없습니다.`,
      },
      {
        id: 'pc-a-ipconfig-all',
        instruction: 'PC A 에서 <code>ipconfig /all</code> 로 받은 값을 모두 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcA', 'all'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'PC의 명령 프롬프트에서 <code>ipconfig /all</code>을 실행하고 DHCP 항목을 확인하세요.'],
        answer: 'DHCP 사용: 예, DHCP 서버 192.168.10.1, 기본 게이트웨이 192.168.10.1',
        explanation: 'IP 뿐 아니라 마스크, 게이트웨이, DNS 서버까지 한 번에 받았습니다. 이 값들은 공유기의 DHCP 풀(Pool) 설정에서 나옵니다.',
      },
      {
        id: 'quiz-gateway',
        instruction: '방금 본 값으로 답하세요.',
        quiz: {
          question: 'PC A 가 DHCP 로 받은 기본 게이트웨이는?',
          options: context => [...new Set(['192.168.10.1', context.ipOf('pcA').address, '255.255.255.0', '169.254.0.1'])],
          answer: '192.168.10.1',
        },
        hints: ['ipconfig 결과의 "기본 게이트웨이" 줄을 보세요.', '게이트웨이는 공유기 R1 자신의 주소입니다.'],
        answer: '192.168.10.1',
        explanation: '공유기가 "밖으로 나갈 때는 나(192.168.10.1)에게 보내라"고 알려 준 것입니다.',
      },
      {
        id: 'pc-b-dhcp',
        instruction: '이번엔 <strong>PC B</strong> 도 "자동으로 IP 주소 받기 (DHCP)"로 바꾸세요. (PC B 랜선은 아직 스위치에 안 꽂혀 있습니다)',
        check: context => context.ipOf('pcB').mode === 'dhcp',
        hints: ['PC B IP 설정 창을 보세요.', 'PC B IP 설정에서 "자동으로 IP 주소 받기 (DHCP)"를 고르고 "적용"을 누릅니다.'],
        answer: 'PC B: 자동으로 IP 주소 받기 (DHCP)',
        explanation: '설정은 바꿨지만 랜선이 연결되지 않아 DHCP 서버를 찾지 못했습니다.',
      },
      {
        id: 'pc-b-apipa',
        instruction: 'PC B 에서 <code>ipconfig</code> 를 입력해 어떤 주소가 붙었는지 보세요.',
        check: context => ipconfigSinceStep(context, 'pcB'),
        hints: ['PC B 명령 프롬프트를 보세요.', 'ipconfig 를 입력합니다. 랜선이 빠져 있으면 미디어 연결 끊김, 링크만 있고 서버가 없으면 169.254 주소가 보입니다.'],
        answer: '미디어 연결 끊김 (링크가 없어서 DHCP 요청을 보내지 못함)',
        explanation: '링크가 없으니 DHCP 요청을 보낼 수 없습니다. 링크는 있는데 서버만 못 찾으면 169.254.x.x(APIPA) 주소가 붙습니다. 실무에서 이 주소를 보면 "DHCP 실패"로 읽으면 됩니다.',
      },
      {
        id: 'pc-b-plug',
        instruction: 'PC B 랜선의 빠진 끝을 스위치 빈 포트에 꽂으세요. Windows 는 링크가 올라오면 자동으로 다시 DHCP 를 요청합니다.',
        check: context => hasLease(context, 'pcB'),
        hints: ['책상 위의 노란 랜선 끝을 보세요.', '노란 랜선 끝을 집어 스위치의 빈 포트에 꽂습니다. 그래도 주소가 안 바뀌면 PC B 에서 ipconfig /renew 를 입력하세요.'],
        answer: '랜선 2 끝 2 → 스위치 빈 포트',
        explanation: context => `링크가 올라오자 PC B 가 <code>${context.ipOf('pcB').address}</code> 를 받았습니다.`,
      },
      {
        id: 'dhcp-binding',
        instruction: '공유기 콘솔에서 <code>show ip dhcp binding</code> 으로 누구에게 어떤 주소를 빌려줬는지 확인하세요.',
        check: context => context.cliSinceStep(['r1'], ['show ip dhcp binding']),
        hints: ['공유기 R1 의 콘솔을 보세요.', `${CLI_BASICS_HINT}`],
        answer: '두 PC 의 MAC 주소와 받은 IP 가 함께 보임',
        explanation: 'DHCP 서버는 MAC 주소를 기준으로 누구에게 어떤 주소를 줬는지 기록합니다. 실무에서 "이 IP 를 쓰는 PC 가 누구지?"를 찾을 때 씁니다.',
      },
      {
        id: 'ping-pc-b',
        instruction: 'PC A 에서 PC B 가 받은 주소로 <code>ping</code> 하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', context.ipOf('pcB').address),
        hints: ['PC B 가 받은 주소는 PC B 화면이나 공유기 표에서 볼 수 있습니다.', context => `ping ${context.ipOf('pcB').address || '(PC B 주소)'} 를 PC A 에서 입력합니다.`],
        answer: context => `PC A 에서 ping ${context.ipOf('pcB').address} 성공`,
        explanation: '자동으로 받은 주소끼리도 같은 네트워크라서 바로 통신됩니다.',
      },
    ],
    summary:
      'DHCP 를 쓰면 PC 를 꽂기만 해도 IP, 마스크, 게이트웨이, DNS 가 자동으로 설정됩니다. <strong>169.254.x.x 주소</strong>는 DHCP 서버를 못 찾았다는 뜻이므로, 이때는 링크와 DHCP 서버 쪽을 점검합니다. 서버나 프린터처럼 주소가 바뀌면 곤란한 장비는 보통 고정 IP 를 씁니다.',
  },
  {
    id: 'lab8-dns',
    number: 8,
    title: 'DNS 로 이름 찾기',
    goal: '웹 서버에 IP 와 이름으로 접속해 보고, 이름으로만 접속이 안 되는 상황을 DNS 설정을 고쳐 해결합니다.',
    terms: [
      { term: 'DNS', english: 'Domain Name System', meaning: '사람이 읽는 이름(www.netlab.local)을 IP 주소로 바꿔 주는 시스템입니다.' },
      { term: 'DNS 서버', english: 'DNS Server', meaning: '이름을 물어보면 IP 를 알려 주는 서버입니다. PC 는 IP 설정의 "DNS 서버" 칸에 적힌 곳에 물어봅니다.' },
      { term: 'nslookup', english: 'Name Server Lookup', meaning: 'DNS 서버에 이름을 직접 물어보는 명령입니다.' },
      { term: '웹 서버', english: 'Web Server', meaning: '브라우저로 접속하면 웹 페이지를 보내 주는 서버입니다.' },
    ],
    topology: DNS_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      api.plug('cable2', 0, 'srv1', 'eth0');
      api.plug('cable2', 1, 'sw1', 'Fa0/2');
      api.setIp('srv1', '192.168.10.100', '255.255.255.0', { dns: '192.168.10.100' });
      // 장애: DNS 서버 주소가 아무도 없는 192.168.10.200 으로 잘못 들어가 있음
      api.setIp('pcA', '192.168.10.10', '255.255.255.0', { dns: '192.168.10.200' });
    },
    steps: [
      {
        id: 'browse-ip',
        instruction: 'PC A 의 <strong>웹 브라우저</strong>에서 <code>http://192.168.10.100</code> 에 접속하세요.',
        check: context => browsedSinceStep(context, 'pcA', false, true),
        hints: ['PC A 창의 "웹 브라우저" 탭을 보세요.', 'PC A 모니터를 클릭하고 "웹 브라우저" 탭의 주소창에 http://192.168.10.100 을 입력한 뒤 Enter 를 누릅니다.'],
        answer: 'PC A 웹 브라우저에서 http://192.168.10.100 접속 성공',
        explanation: 'IP 주소로는 서버 페이지가 열립니다. 선, IP, 서버는 모두 정상이라는 뜻입니다.',
      },
      {
        id: 'browse-name-fail',
        instruction: '같은 웹 브라우저에서 <code>http://www.netlab.local</code>을 여세요.',
        check: context => browsedSinceStep(context, 'pcA', true, false),
        hints: ['같은 브라우저 주소창을 쓰세요.', '주소창에 <code>http://www.netlab.local</code>을 입력하고 접속 결과를 확인하세요.'],
        answer: '"사이트에 연결할 수 없음" 오류',
        explanation: '같은 서버인데 이름으로는 안 열립니다. 이름을 IP 로 바꾸는 과정(DNS)에 문제가 있다는 신호입니다.',
      },
      {
        id: 'nslookup-fail',
        instruction: '<code>PC A</code>에서 <code>nslookup www.netlab.local</code>을 실행하세요.',
        check: context => context.eventsSinceStep('nslookup').some(event => event.deviceId === 'pcA'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'nslookup www.netlab.local 을 입력하고 "서버:"와 "Address:" 줄을 봅니다.'],
        answer: 'DNS request timed out, 서버 Address 192.168.10.200',
        explanation: 'PC A 가 192.168.10.200 에게 물어봤는데 대답이 없습니다. 이 주소에는 DNS 서버가 없습니다.',
      },
      {
        id: 'ipconfig-dns',
        instruction: 'PC A 에서 <code>ipconfig /all</code> 로 DNS 서버 설정을 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcA', 'all'),
        hints: ['ipconfig /all 결과의 "DNS 서버" 줄을 보세요.', 'PC A 명령 프롬프트에서 ipconfig /all 을 입력합니다.'],
        answer: 'DNS 서버 192.168.10.200',
        explanation: 'DNS 서버 칸이 잘못 들어가 있습니다. 실제 DNS 서버는 다른 장비입니다.',
      },
      {
        id: 'quiz-dns-server',
        instruction: '장비 목록에서 DNS 서비스를 제공하는 서버를 찾으세요.',
        quiz: {
          question: '이 실습실에서 DNS 서비스를 하는 장비의 IP 는?',
          options: ['192.168.10.200', '192.168.10.100', '192.168.10.10', '192.168.10.1'],
          answer: '192.168.10.100',
        },
        hints: ['서버 SRV1 을 클릭하면 설명과 앞면 화면에 역할이 보입니다.', 'SRV1 은 웹과 DNS 를 함께 맡고 있고, 주소는 192.168.10.100 입니다.'],
        answer: '192.168.10.100',
        explanation: '웹 서버와 DNS 서버가 같은 장비(SRV1)입니다. 실무에서는 따로 두는 경우가 많습니다.',
      },
      {
        id: 'fix-dns',
        live: true,
        instruction: 'PC A 의 IP 설정에서 <strong>DNS 서버</strong>를 <code>192.168.10.100</code> 으로 고치세요.',
        check: context => context.ipOf('pcA').dns === '192.168.10.100',
        hints: ['PC A IP 설정 창의 "DNS 서버" 칸을 보세요.', 'DNS 서버 칸을 192.168.10.100 으로 바꾸고 "적용"을 누릅니다. IP 와 마스크는 그대로 둡니다.'],
        answer: 'PC A DNS 서버 192.168.10.100',
        explanation: '<code>PC A</code>는 DNS 질의를 <code>SRV1</code>에 보냅니다.',
      },
      {
        id: 'browse-name-success',
        instruction: '다시 브라우저에서 <code>http://www.netlab.local</code> 에 접속하세요.',
        check: context => browsedSinceStep(context, 'pcA', true, true),
        hints: ['PC A 웹 브라우저를 보세요.', '주소창에 http://www.netlab.local 을 입력하고 Enter 를 누릅니다.'],
        answer: '이름으로 접속 성공',
        explanation: '이름이 192.168.10.100 으로 바뀐 뒤 같은 서버에 접속했습니다. DNS 조회 결과는 <code>nslookup www.netlab.local</code>로 확인합니다.',
      },
    ],
    summary:
      '"IP 로는 되는데 이름으로는 안 된다"면 선, IP, 서버는 정상이고 <strong>DNS</strong>가 문제입니다. <code>nslookup</code> 으로 어느 DNS 서버에 물어보는지, 대답이 오는지 확인하고, PC 의 DNS 서버 설정을 점검합니다.',
  },
  {
    id: 'lab9-vlan-trunk',
    number: 9,
    title: 'VLAN 과 트렁크',
    goal: '같은 스위치의 PC 를 부서별 VLAN 으로 나누고, 스위치 두 대에 걸친 같은 VLAN 을 트렁크로 이어 줍니다.',
    terms: [
      { term: 'VLAN', english: 'Virtual LAN', meaning: '스위치 하나를 여러 개의 독립된 네트워크처럼 나누는 기능입니다. VLAN 이 다르면 같은 스위치에 꽂혀 있어도 서로 프레임이 가지 않습니다.' },
      { term: '액세스 포트', english: 'Access Port', meaning: 'VLAN 하나에만 속하는 포트입니다. PC 를 꽂는 포트는 보통 액세스 포트입니다.' },
      { term: '트렁크', english: 'Trunk', meaning: '여러 VLAN 의 프레임을 한 선으로 함께 나르는 포트입니다. 프레임에 VLAN 번호표(802.1Q 태그)를 붙여 구분합니다.' },
      { term: '네이티브 VLAN', english: 'Native VLAN', meaning: '트렁크에서 번호표 없이 오가는 VLAN 입니다. 기본값은 VLAN 1 입니다.' },
    ],
    topology: VLAN_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.plug('cable2', 1, 'sw1', 'Fa0/2');
      api.plug('cable3', 0, 'pcC', 'eth0');
      api.plug('cable3', 1, 'sw2', 'Fa0/1');
      api.plug('cable4', 0, 'pcD', 'eth0');
      api.plug('cable4', 1, 'sw2', 'Fa0/2');
      // VLAN 효과만 보이도록 네 PC 를 같은 서브넷에 둠 (실무에서는 VLAN 마다 서브넷을 따로 씀)
      api.setIp('pcA', '192.168.10.11', '255.255.255.0');
      api.setIp('pcB', '192.168.10.12', '255.255.255.0');
      api.setIp('pcC', '192.168.10.13', '255.255.255.0');
      api.setIp('pcD', '192.168.10.14', '255.255.255.0');
    },
    steps: [
      {
        id: 'ping-before-vlan',
        instruction: '나누기 전 상태 확인: PC A(영업)에서 <code>ping 192.168.10.12</code> (PC B, 개발)',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.12'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.10.12 를 입력합니다.'],
        answer: '성공',
        explanation: '지금은 SW1 의 모든 포트가 기본 VLAN 1 에 있어서 부서가 달라도 서로 통신됩니다.',
      },
      {
        id: 'create-vlans-sw1',
        instruction: 'SW1 콘솔에서 VLAN <code>10</code>(이름 SALES)과 VLAN <code>20</code>(이름 DEV)을 만드세요.',
        check: context => context.vlanExists('sw1', 10) && context.vlanExists('sw1', 20),
        hints: ['스위치 SW1 콘솔을 여세요. 아래층(SW1)과 위층(SW2) 중 아래층입니다.', `${CLI_BASICS_HINT} 설정 모드에서 <code>vlan 10</code>, <code>name SALES</code>, <code>vlan 20</code>, <code>name DEV</code> 순서로 입력합니다.`],
        answer: '<code>enable</code><br><code>configure terminal</code><br><code>vlan 10</code><br><code>name SALES</code><br><code>vlan 20</code><br><code>name DEV</code><br><code>end</code>',
        explanation: 'VLAN 을 만들었지만 아직 어떤 포트도 넣지 않았습니다. 포트를 VLAN 에 넣어야 효과가 생깁니다.',
      },
      {
        id: 'assign-ports-sw1',
        instruction: 'SW1 에서 PC A 포트는 <strong>VLAN 10</strong>, PC B 포트는 <strong>VLAN 20</strong> 액세스 포트로 설정하세요.',
        check: context => accessVlanOf(context, 'pcA') === 10 && accessVlanOf(context, 'pcB') === 20,
        hints: ['PC A 는 SW1 Fa0/1, PC B 는 SW1 Fa0/2 에 꽂혀 있습니다.', '설정 모드에서 <code>interface fa0/1</code> → <code>switchport mode access</code> → <code>switchport access vlan 10</code>, 그다음 <code>interface fa0/2</code> 도 같은 방식으로 vlan 20 을 넣습니다.'],
        answer: '<code>configure terminal</code><br><code>interface fa0/1</code><br><code>switchport mode access</code><br><code>switchport access vlan 10</code><br><code>interface fa0/2</code><br><code>switchport mode access</code><br><code>switchport access vlan 20</code><br><code>end</code>',
        explanation: '<code>Fa0/1</code>은 영업 VLAN, <code>Fa0/2</code>는 개발 VLAN에 속합니다.',
      },
      {
        id: 'show-vlan-sw1',
        instruction: 'SW1 에서 <code>show vlan brief</code> 로 포트가 VLAN 에 들어갔는지 확인하세요.',
        check: context => context.cliSinceStep(['sw1'], ['show vlan brief']),
        hints: ['SW1 콘솔을 보세요.', '설정 모드라면 <code>end</code> 로 나온 뒤 <code>show vlan brief</code> 를 입력합니다. 설정 모드에서 바로 보려면 앞에 <code>do</code> 를 붙입니다.'],
        answer: 'VLAN 10 SALES: Fa0/1, VLAN 20 DEV: Fa0/2',
        explanation: '<code>Ports</code> 열에 VLAN별 포트가 표시됩니다.',
      },
      {
        id: 'ping-after-vlan',
        instruction: 'PC A 에서 다시 <code>ping 192.168.10.12</code> (PC B)',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.12'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.10.12 를 입력하고 실패를 확인합니다.'],
        answer: '요청 시간이 만료되었습니다.',
        explanation: '선도 IP 도 그대로인데 통신이 끊겼습니다. VLAN 이 다르면 스위치가 프레임을 서로 넘겨주지 않기 때문입니다.',
      },
      {
        id: 'connect-switches',
        live: true,
        instruction: '책상 위 보라색 랜선으로 <strong>SW1 과 SW2</strong> 를 연결하세요. (빈 포트 아무 곳이나)',
        check: context => context.linksBetween('sw1', 'sw2').length > 0,
        hints: ['책상 가운데 앞쪽의 보라색 랜선과 두 스위치의 빈 포트를 보세요.', '보라 랜선 한쪽은 SW1 Fa0/8, 다른 쪽은 SW2 Fa0/8 처럼 빈 포트에 꽂습니다.'],
        answer: '랜선 5: SW1 Fa0/8 ↔ SW2 Fa0/8',
        explanation: context => {
          const link = context.linksBetween('sw1', 'sw2')[0];
          return link ? `SW1 <code>${link.portA}</code> 와 SW2 <code>${link.portB}</code> 가 연결됐습니다. 지금은 이 선이 VLAN 1 만 나릅니다.` : '두 스위치가 연결됐습니다.';
        },
      },
      {
        id: 'assign-ports-sw2',
        instruction: 'SW2 에도 VLAN 10, 20 을 만들고 PC C 포트는 <strong>VLAN 10</strong>, PC D 포트는 <strong>VLAN 20</strong> 으로 설정하세요.',
        check: context => accessVlanOf(context, 'pcC') === 10 && accessVlanOf(context, 'pcD') === 20,
        hints: ['위층 스위치 SW2 의 콘솔을 여세요. PC C 는 SW2 Fa0/1, PC D 는 SW2 Fa0/2 입니다.', 'SW1 에서 한 것과 똑같이 vlan 10/20 을 만들고 interface fa0/1, fa0/2 에 switchport access vlan 을 넣습니다.'],
        answer: '<code>enable</code><br><code>configure terminal</code><br><code>vlan 10</code><br><code>name SALES</code><br><code>vlan 20</code><br><code>name DEV</code><br><code>interface fa0/1</code><br><code>switchport mode access</code><br><code>switchport access vlan 10</code><br><code>interface fa0/2</code><br><code>switchport mode access</code><br><code>switchport access vlan 20</code><br><code>end</code>',
        explanation: '두 스위치 모두 같은 VLAN 번호를 씁니다. VLAN 은 번호로 구분하므로 스위치끼리 번호가 같아야 합니다.',
      },
      {
        id: 'trunk',
        instruction: '두 스위치를 잇는 포트를 양쪽 모두 <strong>트렁크</strong>로 설정하세요.',
        check: context =>
          context.linksBetween('sw1', 'sw2').some(link =>
            context.switchPortConfig('sw1', link.portA).mode === 'trunk' && context.switchPortConfig('sw2', link.portB).mode === 'trunk'),
        hints: ['보라 랜선이 꽂힌 SW1 포트와 SW2 포트를 확인하세요.', '양쪽 스위치에서 각각 <code>interface fa0/8</code> (꽂은 포트 번호) → <code>switchport mode trunk</code> 를 입력합니다.'],
        answer: 'SW1, SW2 각각: <code>configure terminal</code><br><code>interface fa0/8</code><br><code>switchport mode trunk</code><br><code>end</code>',
        explanation: '트렁크는 프레임에 VLAN 번호표를 붙여 보냅니다. 받는 쪽도 트렁크여야 번호표를 읽고 맞는 VLAN 으로 넘깁니다.',
      },
      {
        id: 'show-trunk',
        instruction: '둘 중 한 스위치에서 <code>show interfaces trunk</code> 로 트렁크가 동작하는지 확인하세요.',
        check: context => context.cliSinceStep(['sw1', 'sw2'], ['show interfaces trunk']),
        hints: ['SW1 이나 SW2 콘솔을 보세요.', '<code>show interfaces trunk</code> 를 입력합니다. Status 가 trunking 이면 정상입니다.'],
        answer: 'Fa0/8 on 802.1q trunking 1',
        explanation: 'trunking 상태면 두 스위치 사이로 VLAN 10 과 20 이 모두 지나갑니다.',
      },
      {
        id: 'ping-same-vlan',
        instruction: 'PC A(VLAN 10) 에서 <code>ping 192.168.10.13</code> (PC C, VLAN 10)',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.13'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.10.13 을 입력합니다. 실패하면 PC C 포트 VLAN 과 트렁크 양쪽 설정을 확인하세요.'],
        answer: '성공',
        explanation: '다른 스위치에 있어도 같은 VLAN 이면 트렁크를 타고 통신합니다.',
      },
      {
        id: 'ping-other-vlan',
        instruction: '마지막으로 PC A 에서 <code>ping 192.168.10.14</code> (PC D, VLAN 20)',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.10.14'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.10.14 를 입력하고 실패를 확인합니다.'],
        answer: '요청 시간이 만료되었습니다.',
        explanation: '트렁크로 이어져 있어도 VLAN 이 다르면 섞이지 않습니다.',
      },
    ],
    summary:
      'VLAN 은 스위치를 논리적으로 나눠 부서끼리 프레임이 섞이지 않게 합니다. PC 포트는 <strong>액세스</strong>, 스위치끼리 잇는 포트는 <strong>트렁크</strong>로 설정하고, 두 스위치의 VLAN 번호를 맞춥니다. 실무에서는 VLAN 마다 서브넷을 따로 두고, VLAN 사이 통신은 라우터(또는 L3 스위치)를 거칩니다.',
  },
  {
    id: 'lab10-static-routing',
    number: 10,
    title: '정적 라우팅',
    goal: '라우터 두 대를 사이에 둔 두 네트워크가 통신하도록, 가는 경로와 돌아오는 경로를 직접 설정합니다.',
    terms: [
      { term: '라우팅 테이블', english: 'Routing Table', meaning: '라우터가 "이 목적지로는 어디로 보낸다"를 적어 둔 표입니다.' },
      { term: '직접 연결', english: 'Connected', meaning: '라우터 인터페이스가 직접 붙어 있는 네트워크입니다. 따로 설정하지 않아도 표에 들어갑니다(C).' },
      { term: '정적 경로', english: 'Static Route', meaning: '관리자가 손으로 넣는 경로입니다(S). <code>ip route 목적지 마스크 다음홉</code> 형식입니다.' },
      { term: '다음 홉', english: 'Next Hop', meaning: '패킷을 넘겨줄 바로 옆 라우터의 주소입니다.' },
    ],
    topology: STATIC_ROUTING_TOPOLOGY,
    setup(api) {
      api.configureInterface('r1', 'Gi0/0', '192.168.10.1', '255.255.255.0');
      api.configureInterface('r1', 'Gi0/1', '10.0.12.1', '255.255.255.252');
      api.configureInterface('r2', 'Gi0/0', '192.168.20.1', '255.255.255.0');
      api.configureInterface('r2', 'Gi0/1', '10.0.12.2', '255.255.255.252');
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'r1', 'Gi0/0');
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.plug('cable2', 1, 'r2', 'Gi0/0');
      api.plug('cable3', 0, 'r1', 'Gi0/1');
      api.plug('cable3', 1, 'r2', 'Gi0/1');
      api.setIp('pcA', '192.168.10.10', '255.255.255.0', { gateway: '192.168.10.1' });
      api.setIp('pcB', '192.168.20.10', '255.255.255.0', { gateway: '192.168.20.1' });
    },
    steps: [
      {
        id: 'symptom',
        instruction: '<code>PC A</code>에서 <code>ping 192.168.20.10</code>을 실행하세요.',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['PC A 명령 프롬프트를 보세요.', '명령 프롬프트에서 <code>ping 192.168.20.10</code>을 실행하고 응답을 확인하세요.'],
        answer: '192.168.10.1의 응답: 대상 호스트에 연결할 수 없습니다.',
        explanation: 'R1(192.168.10.1)이 "그 목적지로 가는 길을 모른다"고 답했습니다. Windows 는 이 답장도 "받음"으로 세지만 실제로는 실패입니다.',
      },
      {
        id: 'show-route-r1',
        instruction: '아래층 <strong>R1</strong> 콘솔에서 <code>show ip route</code> 로 라우팅 테이블을 보세요.',
        check: context => context.cliSinceStep(['r1'], ['show ip route']),
        hints: ['라우터 R1(아래층) 콘솔을 보세요.', `${CLI_BASICS_HINT}`],
        answer: 'C 192.168.10.0/24, C 10.0.12.0/30 만 있고 192.168.20.0 은 없음',
        explanation: 'R1 은 자기에게 직접 붙은 두 네트워크만 압니다. 192.168.20.0/24 는 R2 뒤에 있어서 R1 은 모릅니다.',
      },
      {
        id: 'route-r1',
        instruction: 'R1 에 192.168.20.0/24 로 가는 정적 경로를 넣으세요. 다음 홉은 R2 의 <code>10.0.12.2</code> 입니다.',
        check: context => context.hasRoute('r1', '192.168.20.10'),
        hints: ['형식은 <code>ip route 목적지네트워크 마스크 다음홉</code> 이고 설정 모드에서 입력합니다.', '<code>configure terminal</code> 후 <code>ip route 192.168.20.0 255.255.255.0 10.0.12.2</code> 를 입력합니다.'],
        answer: '<code>enable</code><br><code>configure terminal</code><br><code>ip route 192.168.20.0 255.255.255.0 10.0.12.2</code><br><code>end</code>',
        explanation: '<code>R1</code>은 <code>192.168.20.0/24</code>로 가는 패킷을 <code>10.0.12.2</code>로 전달합니다.',
      },
      {
        id: 'ping-half',
        instruction: 'PC A 에서 다시 <code>ping 192.168.20.10</code>',
        check: context => pingFailedSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['메시지가 어떻게 바뀌었는지 보세요.', '<code>ping 192.168.20.10</code>의 응답 여부를 확인하세요.'],
        answer: '요청 시간이 만료되었습니다.',
        explanation: '요청은 R1, R2 를 지나 PC B 까지 갑니다. 그런데 PC B 의 응답을 받은 R2 가 192.168.10.0/24 로 가는 길을 몰라 버립니다. 돌아오는 길이 없는 것입니다.',
      },
      {
        id: 'route-r2',
        instruction: '위층 <strong>R2</strong> 에 192.168.10.0/24 로 돌아가는 경로를 넣으세요. 다음 홉은 R1 의 <code>10.0.12.1</code> 입니다.',
        check: context => context.hasRoute('r2', '192.168.10.10'),
        hints: ['라우터 R2(위층) 콘솔을 여세요. 먼저 <code>show ip route</code> 로 표를 봐도 좋습니다.', '<code>configure terminal</code> 후 <code>ip route 192.168.10.0 255.255.255.0 10.0.12.1</code> 을 입력합니다.'],
        answer: '<code>enable</code><br><code>configure terminal</code><br><code>ip route 192.168.10.0 255.255.255.0 10.0.12.1</code><br><code>end</code>',
        explanation: '두 라우터의 경로 표에 상대 LAN이 등록됐습니다.',
      },
      {
        id: 'ping-success',
        instruction: 'PC A 에서 <code>ping 192.168.20.10</code> 으로 통신을 확인하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.20.10'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'ping 192.168.20.10 을 입력합니다. 응답의 TTL을 확인하세요.'],
        answer: '성공, TTL=126',
        explanation: '라우터 두 대를 지나서 TTL 이 128 에서 2 줄었습니다.',
      },
      {
        id: 'tracert',
        instruction: 'PC A 에서 <code>tracert 192.168.20.10</code> 으로 경로를 확인하세요.',
        check: context => context.eventsSinceStep('tracert').some(event => event.deviceId === 'pcA' && event.success),
        hints: ['PC A 명령 프롬프트를 보세요.', 'tracert 192.168.20.10 을 입력합니다.'],
        answer: '1 192.168.10.1, 2 10.0.12.2, 3 192.168.20.10',
        explanation: 'R1, R2 를 차례로 지나 PC B 에 도착합니다. 각 줄의 주소는 패킷이 들어간 쪽 인터페이스 주소입니다.',
      },
    ],
    summary:
      '라우터는 직접 붙은 네트워크만 저절로 압니다. 그 너머의 네트워크는 정적 경로(또는 OSPF 같은 라우팅 프로토콜)로 알려 줘야 합니다. 그리고 경로는 <strong>가는 길과 돌아오는 길</strong>을 모두 설정해야 통신이 됩니다.',
  },
  {
    id: 'lab11-troubleshooting',
    number: 11,
    title: '종합 장애 해결',
    goal: '실무에서 자주 듣는 두 가지 신고를 재현하고, 지금까지 배운 순서로 원인을 찾아 고칩니다.',
    terms: [
      { term: '증상 재현', english: 'Reproduce', meaning: '신고받은 문제를 직접 다시 일으켜 보는 것입니다. 재현이 돼야 고쳤는지도 확인할 수 있습니다.' },
      { term: '비교 점검', english: 'Compare with working', meaning: '잘 되는 자리와 안 되는 자리를 나란히 놓고 차이를 찾는 방법입니다.' },
      { term: '계층별 점검', english: 'Bottom-up', meaning: '링크(LED) → 스위치 설정(VLAN) → IP → 이름(DNS) 순서로 아래부터 확인하는 방법입니다.' },
    ],
    topology: TROUBLESHOOTING_TOPOLOGY,
    setup(api) {
      api.plug('cable1', 0, 'pcA', 'eth0');
      api.plug('cable1', 1, 'sw1', 'Fa0/1');
      api.plug('cable2', 0, 'pcB', 'eth0');
      api.plug('cable2', 1, 'sw1', 'Fa0/2');
      api.plug('cable3', 0, 'pcC', 'eth0');
      api.plug('cable3', 1, 'sw1', 'Fa0/3');
      api.plug('cable4', 0, 'srv1', 'eth0');
      api.plug('cable4', 1, 'sw1', 'Fa0/8');
      api.setIp('srv1', '192.168.10.100', '255.255.255.0', { dns: '192.168.10.100' });
      api.setIp('pcA', '192.168.10.10', '255.255.255.0', { dns: '192.168.10.100' });
      // 장애 2: PC B 의 DNS 서버가 아무 서비스도 없는 주소로 잘못 들어가 있음
      api.setIp('pcB', '192.168.10.20', '255.255.255.0', { dns: '192.168.10.1' });
      api.setIp('pcC', '192.168.10.30', '255.255.255.0', { dns: '192.168.10.100' });
      // 장애 1: PC C 가 꽂힌 Fa0/3 가 손님용 VLAN 99 에 들어가 있음
      api.createVlan('sw1', 99, 'GUEST');
      api.setSwitchPort('sw1', 'Fa0/3', { mode: 'access', accessVlan: 99 });
    },
    steps: [
      {
        id: 'case1-reproduce',
        instruction: '<strong>신고 1.</strong> "PC C 자리만 서버가 안 돼요." PC C 에서 <code>ping 192.168.10.100</code> 으로 재현하세요.',
        check: context => pingFailedSinceStep(context, 'pcC', '192.168.10.100'),
        hints: ['PC C 명령 프롬프트를 보세요.', 'PC C 에서 ping 192.168.10.100 을 입력합니다.'],
        answer: '요청 시간이 만료되었습니다.',
        explanation: '신고대로 PC C 에서는 서버가 응답하지 않습니다.',
      },
      {
        id: 'case1-compare',
        instruction: '비교: 잘 되는 자리인 PC A 에서도 <code>ping 192.168.10.100</code> 을 하세요.',
        check: context => pingSucceededSinceStep(context, 'pcA', '192.168.10.100'),
        hints: ['PC A 명령 프롬프트를 보세요.', 'PC A 에서 ping 192.168.10.100 을 입력합니다.'],
        answer: '성공',
        explanation: 'PC A 는 됩니다. 서버 자체는 정상이고, PC C 자리에만 문제가 있다는 뜻입니다.',
      },
      {
        id: 'case1-led',
        instruction: '1단계: 스위치를 클릭해 PC C 포트의 링크 LED 를 확인하세요.',
        check: context => inspectedSinceStep(context, ['sw1', 'pcC']),
        hints: ['스위치 SW1 의 Fa0/3 LED 를 보세요.', '스위치를 클릭해 가까이 봅니다. Fa0/3 LED 가 켜져 있으면 선은 정상입니다.'],
        answer: 'Fa0/3 LED 켜짐, 링크 정상',
        explanation: '스위치 포트와 케이블의 링크가 정상입니다.',
      },
      {
        id: 'case1-ipconfig',
        instruction: '2단계: PC C 에서 <code>ipconfig</code> 로 IP 설정을 확인하세요.',
        check: context => ipconfigSinceStep(context, 'pcC'),
        hints: ['PC C 명령 프롬프트를 보세요.', 'ipconfig 를 입력해 192.168.10.30/24 인지 확인합니다.'],
        answer: '192.168.10.30, 255.255.255.0, 정상',
        explanation: 'IP 도 서버와 같은 네트워크로 정상입니다. 선과 IP 가 다 맞는데 안 된다면 그 사이, 즉 스위치 설정을 의심합니다.',
      },
      {
        id: 'case1-switch',
        instruction: '3단계: 스위치 콘솔에서 PC C 포트(Fa0/3)가 어떤 VLAN 에 있는지 확인하세요.',
        check: context => context.cliSinceStep(['sw1'], ['show vlan brief', 'show interfaces status', 'show running-config']),
        hints: ['스위치 SW1 콘솔을 보세요.', '<code>show vlan brief</code> 나 <code>show interfaces status</code> 를 입력하고 Fa0/3 줄을 찾습니다.'],
        answer: 'Fa0/3 이 VLAN 99 (GUEST) 에 있음. 서버 포트 Fa0/8 은 VLAN 1',
        explanation: 'PC C 포트만 손님용 VLAN 99 에 들어가 있습니다. 서버는 VLAN 1 이라서 PC C 와 프레임이 오가지 않습니다.',
      },
      {
        id: 'case1-fix',
        instruction: '고치기: PC C 포트를 서버와 같은 <strong>VLAN 1</strong> 로 되돌리세요.',
        check: context => accessVlanOf(context, 'pcC') !== null && accessVlanOf(context, 'pcC') === accessVlanOf(context, 'srv1'),
        hints: ['Fa0/3 인터페이스 설정에서 access vlan 을 바꿉니다.', '<code>configure terminal</code> → <code>interface fa0/3</code> → <code>switchport access vlan 1</code> → <code>end</code>'],
        answer: '<code>enable</code><br><code>configure terminal</code><br><code>interface fa0/3</code><br><code>switchport access vlan 1</code><br><code>end</code>',
        explanation: 'PC C 포트가 서버와 같은 VLAN 으로 돌아왔습니다.',
      },
      {
        id: 'case1-retest',
        instruction: '다시 테스트: PC C 에서 <code>ping 192.168.10.100</code>',
        check: context => pingSucceededSinceStep(context, 'pcC', '192.168.10.100'),
        hints: ['PC C 명령 프롬프트를 보세요.', 'ping 192.168.10.100 을 다시 입력합니다.'],
        answer: '성공',
        explanation: '신고 1 해결. 원인은 스위치 포트 VLAN 설정이었습니다. LED 와 IP 가 정상인데 한 자리만 안 되면 스위치 포트 설정을 봅니다.',
      },
      {
        id: 'case2-ip',
        instruction: '<strong>신고 2.</strong> "PC B 에서 IP 로는 열리는데 이름으로는 안 열려요." PC B 브라우저로 <code>http://192.168.10.100</code> 에 접속하세요.',
        check: context => browsedSinceStep(context, 'pcB', false, true),
        hints: ['PC B 의 웹 브라우저를 보세요.', 'PC B 모니터를 클릭하고 "웹 브라우저" 탭에서 http://192.168.10.100 을 입력합니다.'],
        answer: '접속 성공',
        explanation: 'IP 로는 열립니다. 선, IP, 서버, 웹 서비스는 정상입니다.',
      },
      {
        id: 'case2-name',
        instruction: '이름으로 <code>http://www.netlab.local</code> 에 접속해 증상을 재현하세요.',
        check: context => browsedSinceStep(context, 'pcB', true, false),
        hints: ['같은 브라우저를 쓰세요.', 'http://www.netlab.local 을 입력합니다.'],
        answer: '사이트에 연결할 수 없음',
        explanation: '신고대로 이름으로는 안 열립니다. 이름 해석(DNS)을 의심합니다.',
      },
      {
        id: 'case2-find',
        instruction: '원인 찾기: PC B 에서 <code>nslookup www.netlab.local</code> 이나 <code>ipconfig /all</code> 로 DNS 설정을 확인하세요.',
        check: context =>
          context.eventsSinceStep('nslookup').some(event => event.deviceId === 'pcB') || ipconfigSinceStep(context, 'pcB', 'all'),
        hints: ['PC B 명령 프롬프트를 보세요.', '<code>PC B</code>에서 <code>nslookup</code> 또는 <code>ipconfig /all</code>로 DNS 서버 주소를 읽고 <code>PC A</code>의 출력과 비교하세요.'],
        answer: 'PC B 의 DNS 서버가 192.168.10.1 (아무 서비스도 없는 주소)',
        explanation: 'PC B 는 DNS 서버로 192.168.10.1 을 쓰고 있는데, 이 실습실에는 그 주소의 장비가 없습니다. 정상 자리(PC A)는 192.168.10.100 을 씁니다.',
      },
      {
        id: 'case2-fix',
        live: true,
        instruction: '고치기: PC B 의 DNS 서버를 <code>192.168.10.100</code> 으로 바꾸세요.',
        check: context => context.ipOf('pcB').dns === '192.168.10.100',
        hints: ['PC B IP 설정의 DNS 서버 칸을 보세요.', 'DNS 서버 칸에 192.168.10.100 을 넣고 "적용"을 누릅니다.'],
        answer: 'PC B DNS 서버 192.168.10.100',
        explanation: '<code>PC B</code>도 DNS 질의를 <code>SRV1</code>에 보냅니다.',
      },
      {
        id: 'case2-retest',
        instruction: '다시 테스트: PC B 브라우저에서 <code>http://www.netlab.local</code>',
        check: context => browsedSinceStep(context, 'pcB', true, true),
        hints: ['PC B 웹 브라우저를 보세요.', 'http://www.netlab.local 을 다시 입력합니다.'],
        answer: '이름으로 접속 성공',
        explanation: '신고 2 해결. 원인은 PC 의 DNS 서버 설정이었습니다.',
      },
    ],
    summary:
      '두 신고 모두 <strong>재현 → 잘 되는 곳과 비교 → 아래 계층부터 점검 → 고치기 → 다시 테스트</strong> 순서로 풀었습니다. "한 자리만 안 된다"면 그 자리의 선과 스위치 포트 설정을, "IP 로는 되는데 이름으로는 안 된다"면 DNS 를 먼저 봅니다. 이 순서는 실제 장비에서도 그대로 통합니다.',
  },
];

// 다음에 함께 추가할 실습 목록임. 엔진은 "준비 중"으로만 표시함.
const LAB_ROADMAP = [];
