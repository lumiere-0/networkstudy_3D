'use strict';
// 회사 네트워크 구성도 학습 데이터와 계산임. DOM 을 쓰지 않으므로 Node 에서도 그대로 불러 점검할 수 있음.
// 구성도 그림, 장비 설명, 경로 계산, 체크리스트가 모두 아래 시나리오 객체 하나를 읽음.
// 새 회사 유형은 zones, devices(zone 포함), links, policies, flows, checklist(goal 은 데이터) 를 채워 DIAGRAM_SCENARIOS 에 넣으면 됨.

/* ---------- 1. 용어 풀이 (처음 나오는 용어는 실제 상황 예로 설명함) ---------- */

const DIAGRAM_GLOSSARY = {
  lan: {
    term: '내부 네트워크 (LAN, Local Area Network)',
    text: '같은 사무실 안에서 스위치로 묶인 장비들입니다. 같은 LAN 안의 통신은 공유기를 거치지 않습니다.',
    example: '예: 같은 층 동료에게 서류를 건넬 때는 건물 정문을 나갈 필요가 없는 것과 같습니다.',
  },
  switch: {
    term: '스위치 (Switch)',
    text: '사무실 안 장비들을 랜선으로 한곳에 모아 주는 장비입니다. 받는 장비의 MAC 주소를 보고 그 장비가 꽂힌 포트로만 보냅니다.',
    example: '예: 층마다 있는 우편함 정리 담당자처럼, 받는 사람 이름표를 보고 그 사람 칸에만 넣어 줍니다.',
  },
  ap: {
    term: '무선 AP (Access Point)',
    text: '전파로 Wi-Fi 를 만들어 노트북과 휴대폰을 유선 네트워크에 이어 주는 장비입니다. 길을 정하지는 않고 무선과 유선을 이어 주기만 합니다.',
    example: '예: 카페 천장에 붙은 하얀 원반이 AP 입니다. 집에서 쓰는 "와이파이 공유기"는 공유기와 AP 가 한 상자에 들어 있는 것입니다.',
  },
  router: {
    term: '인터넷 공유기 (Router)',
    text: '사무실 내부 네트워크와 바깥 인터넷 사이의 관문입니다. 목적지가 사무실 밖이면 인터넷으로 내보내고, 돌아온 응답을 맞는 장비에게 넘겨 줍니다.',
    example: '예: 건물 정문 경비실처럼 밖으로 나가는 사람과 들어오는 택배를 모두 거칩니다.',
  },
  gateway: {
    term: '기본 게이트웨이 (Default Gateway)',
    text: '내 네트워크 밖으로 보낼 때 맡기는 첫 번째 라우터 주소입니다. 이 사무실에서는 공유기의 192.168.0.1 입니다.',
    example: '예: 외부로 보내는 우편물은 모두 1층 우편실에 맡기는 것과 같습니다.',
  },
  nat: {
    term: 'NAT (Network Address Translation, 주소 변환)',
    text: '사무실 PC 들의 사설 IP(192.168.x.x)를 공유기가 가진 공인 IP 하나로 바꿔 인터넷에 내보내는 기능입니다. 누가 보냈는지 표에 적어 두었다가 응답을 돌려줍니다.',
    example: '예: 회사 대표번호 하나로 여러 직원이 외부에 전화하고, 걸려 온 회신은 교환원이 내선으로 돌려주는 것과 같습니다.',
  },
  isp: {
    term: '인터넷과 ISP (Internet Service Provider, 통신사)',
    text: '전 세계 네트워크가 서로 이어진 것이 인터넷이고, 우리 회사를 거기에 이어 주는 회사가 ISP 입니다. 이 구간은 회사가 직접 관리하지 않습니다.',
    example: '예: 사무실 인터넷 회선을 개통해 준 통신사가 ISP 입니다. 회선 장애는 통신사에 문의합니다.',
  },
  wireless: {
    term: '무선 연결 (Wi-Fi)',
    text: '랜선 대신 전파로 AP 와 이어진 연결입니다. AP 가 꺼지면 무선으로 붙은 장비만 끊깁니다.',
    example: '예: 회의실에서 노트북을 Wi-Fi 에 붙이는 것이 무선 연결입니다.',
  },
  vlan: {
    term: 'VLAN (Virtual LAN, 가상 랜)',
    text: '스위치 한 대 안의 포트를 여러 개의 독립된 네트워크로 나누는 기능입니다. VLAN 이 다르면 같은 스위치에 꽂혀 있어도 라우팅 없이는 통신하지 못합니다.',
    example: '예: 한 건물에서 층마다 출입증을 따로 써서 다른 층에는 못 들어가게 하는 것과 같습니다. 손님 Wi-Fi 를 사내망과 떼어 놓을 때 씁니다.',
  },
  trunk: {
    term: '트렁크 (Trunk)',
    text: '여러 VLAN 의 데이터를 랜선 한 가닥으로 함께 나르는 연결입니다. 프레임마다 VLAN 번호 꼬리표(태그)를 붙여 구분합니다.',
    example: '예: 여러 회사 택배를 트럭 한 대에 싣되, 상자마다 회사 이름표를 붙이는 것과 같습니다.',
  },
  l3switch: {
    term: 'L3 스위치 (Layer 3 Switch)',
    text: '스위치이면서 라우터처럼 서로 다른 VLAN(네트워크) 사이를 이어 주는 장비입니다. VLAN 마다 게이트웨이 주소를 가집니다.',
    example: '예: 층과 층을 잇는 엘리베이터 관리실처럼, 사람을 다른 층으로 보내 주면서 누가 어느 층에 갈 수 있는지도 정합니다.',
  },
  acl: {
    term: 'ACL (Access Control List, 접근 제어 목록)',
    text: '라우터나 L3 스위치에 적어 두는 "이 출발지에서 이 목적지로 가는 패킷은 허용 또는 차단" 규칙 목록입니다. 위에서부터 비교해 처음 맞는 규칙을 따릅니다.',
    example: '예: 경비실에 붙은 "손님은 서버실 출입 금지" 명단과 같습니다.',
  },
  firewall: {
    term: '방화벽 (Firewall)',
    text: '네트워크 구역 사이에서 허용한 통신만 통과시키고 나머지는 막는 보안 장비입니다. 허용한 요청의 응답은 기억해 두었다가 자동으로 통과시킵니다.',
    example: '예: 출입증(허용 규칙)이 있는 사람만 들여보내는 회사 보안 게이트와 같습니다.',
  },
  vpn: {
    term: 'VPN (Virtual Private Network, 가상 사설망)',
    text: '인터넷 같은 공용 구간 위에 암호화된 "터널"을 만들어 떨어진 두 곳을 사내망처럼 잇는 기술입니다. 사이트 간 VPN 은 지사와 본사의 장비끼리 터널을 맺어서, 직원 PC 에는 따로 프로그램을 깔지 않아도 됩니다.',
    example: '예: 일반 도로(인터넷)를 달리지만 잠긴 현금 수송차(암호화)에 실어서, 길에서 누가 봐도 안의 내용은 알 수 없는 것과 같습니다.',
  },
  dmz: {
    term: 'DMZ (공개 구간, DeMilitarized Zone)',
    text: '외부 고객이 접속해야 하는 서버(웹 서버 등)만 따로 두는 구역입니다. 이 서버가 공격당해도 내부망까지 바로 뚫리지 않도록 방화벽으로 나눕니다.',
    example: '예: 회사 1층 고객 상담실처럼 손님을 받지만, 그 안쪽 사무실로는 바로 들어갈 수 없는 공간입니다.',
  },
  db: {
    term: 'DB (데이터베이스 서버)',
    text: '회원 정보, 주문, 상품 같은 중요한 데이터를 저장하는 서버입니다. 외부에서 직접 닿지 못하게 내부 깊숙이 둡니다.',
    example: '예: 정해진 직원(웹 서버, 앱 서버)만 열 수 있는 금고입니다.',
  },
  cloud: {
    term: '클라우드와 VPC (Virtual Private Cloud)',
    text: '클라우드 회사의 데이터센터 안에 우리 회사만 쓰는 가상 네트워크(VPC)를 만들어 서버를 두는 방식입니다.',
    example: '예: 큰 건물 안에 우리 회사만 쓰는 잠긴 사무실을 빌리는 것과 같습니다.',
  },
  subnet: {
    term: '공개 서브넷과 비공개 서브넷 (Public / Private Subnet)',
    text: '공개 서브넷은 인터넷에서 들어올 길(인터넷 게이트웨이)이 있는 구역이고, 비공개 서브넷은 그런 길도 공인 IP 도 없어 외부에서 직접 닿을 수 없는 구역입니다.',
    example: '예: 공개 서브넷은 건물 로비, 비공개 서브넷은 직원 전용 층입니다.',
  },
  igw: {
    term: '인터넷 게이트웨이 (Internet Gateway)',
    text: 'VPC 와 인터넷을 잇는 관문입니다. 이 관문과 이어진 공개 서브넷만 인터넷과 직접 주고받습니다.',
    example: '예: 건물 정문입니다. 정문으로 곧장 갈 수 있는 곳은 로비(공개 구간)뿐입니다.',
  },
  lb: {
    term: '로드 밸런서 (Load Balancer)',
    text: '고객 요청을 받아 뒤쪽 여러 앱 서버에 나눠 보내는 장비입니다. 고객은 로드 밸런서 주소만 알고 앱 서버 주소는 모릅니다.',
    example: '예: 은행 번호표 기계처럼 손님을 비어 있는 창구로 보내 줍니다.',
  },
  privateLine: {
    term: '사설 연결 (Private Connection, 전용 회선)',
    text: '사무실과 클라우드를 인터넷을 거치지 않는 전용 회선이나 VPN 으로 잇는 연결입니다. 직원은 이 길로 비공개 구간 서비스에 접속합니다.',
    example: '예: 본사와 물류창고 사이에 회사 전용 도로를 따로 놓은 것과 같습니다.',
  },
  tenant: {
    term: '입주사 분리 (Tenant Isolation)',
    text: '건물 네트워크 하나를 여러 회사가 함께 쓸 때, 회사마다 VLAN 을 나누고 방화벽으로 서로 접근하지 못하게 막는 것입니다.',
    example: '예: 공유 오피스에서 각 회사 방은 그 회사 출입카드로만 열리는 것과 같습니다.',
  },
};

/* ---------- 2. 회사 유형 ---------- */

const SMALL_OFFICE_SCENARIO = {
  id: 'small-office',
  ready: true,
  title: '소규모 사무실',
  summary: '직원 열 명 안팎의 사무실 예시입니다. 직원 PC 와 프린터는 스위치에, 노트북은 무선 AP 에 연결하고, 인터넷 공유기 한 대로 인터넷에 나갑니다.',
  exampleNote: '실제 회사마다 장비 수와 주소는 다릅니다. 이 구성은 작은 사무실에서 흔히 쓸 수 있는 예시입니다.',
  focus: '사무실에서 인터넷으로 나가는 길과, 사무실 안 프린터로 가는 길을 비교해 봅니다.',
  finishText: '인터넷으로 가는 길은 공유기를 지나고, 사무실 안 프린터로 가는 길은 스위치에서 끝난다는 것을 확인했습니다. 그래서 인터넷 회선이 끊겨도 인쇄는 됩니다.',
  viewBox: [0, 0, 1200, 720],
  zones: [
    { id: 'office', label: '사무실 (내부 네트워크 192.168.0.0/24)', x: 30, y: 40, width: 790, height: 650, tone: 'inside' },
    { id: 'internet', label: '인터넷 (회사 밖)', x: 860, y: 40, width: 310, height: 650, tone: 'outside' },
  ],
  devices: [
    {
      id: 'pc1', name: '직원 PC 1', type: 'pc', zone: 'office', x: 150, y: 170, address: '192.168.0.11',
      role: '직원이 업무에 쓰는 데스크톱입니다. 랜선으로 스위치에 연결되어 있습니다.',
      impact: 'PC 1 을 쓰는 직원 한 명만 영향을 받습니다. 다른 직원은 그대로 일합니다.',
      terms: ['lan'], labs: ['lab2-ip-ping'],
    },
    {
      id: 'pc2', name: '직원 PC 2', type: 'pc', zone: 'office', x: 150, y: 360, address: '192.168.0.12',
      role: '다른 직원의 데스크톱입니다. PC 1 과 같은 스위치에 연결되어 있습니다.',
      impact: 'PC 2 를 쓰는 직원 한 명만 영향을 받습니다.',
      terms: ['lan'], labs: ['lab2-ip-ping'],
    },
    {
      id: 'printer', name: '프린터', type: 'printer', zone: 'office', x: 150, y: 550, address: '192.168.0.50',
      role: '사무실 공용 네트워크 프린터입니다. 스위치에 랜선으로 연결되어 있어 PC 와 노트북 모두 인쇄할 수 있습니다.',
      impact: '인쇄만 안 됩니다. 인터넷과 다른 업무는 그대로입니다.',
      terms: ['lan'], labs: [],
    },
    {
      id: 'sw', name: '스위치', type: 'switch', zone: 'office', x: 420, y: 360, address: '',
      role: '사무실 유선 장비(PC, 프린터, AP, 공유기)를 한곳에 모아 서로 이어 주는 중심 장비입니다.',
      impact: '유선 PC, 프린터, AP 뒤의 노트북까지 사무실 전체가 서로 통신하지 못하고 인터넷도 안 됩니다.',
      terms: ['switch', 'lan'], labs: ['lab1-cabling', 'lab4-mac-table'],
    },
    {
      id: 'ap', name: '무선 AP', type: 'ap', zone: 'office', x: 420, y: 570, address: '',
      role: '사무실에 Wi-Fi 를 만들어 노트북을 유선 네트워크(스위치)에 이어 줍니다.',
      impact: 'Wi-Fi 로 붙는 노트북만 영향을 받습니다. 유선 PC 와 프린터는 그대로입니다.',
      terms: ['ap', 'wireless'], labs: [],
    },
    {
      id: 'laptop', name: '노트북', type: 'laptop', zone: 'office', x: 640, y: 570, address: '192.168.0.101',
      role: '회의실에서도 쓰는 직원 노트북입니다. 랜선 없이 Wi-Fi 로 AP 에 연결됩니다.',
      impact: '노트북 사용자 한 명만 영향을 받습니다.',
      terms: ['wireless'], labs: [],
    },
    {
      id: 'router', name: '인터넷 공유기', type: 'router', zone: 'office', x: 680, y: 360, address: '내부 192.168.0.1 / 외부 203.0.113.10',
      role: '사무실 네트워크와 인터넷 사이의 관문입니다. 모든 PC 의 기본 게이트웨이이고, 사설 IP 를 공인 IP 로 바꿔(NAT) 인터넷에 내보냅니다.',
      impact: '모든 직원이 인터넷을 못 씁니다. 사무실 안 인쇄는 스위치만으로 되므로 계속 됩니다. 다만 공유기가 IP 를 나눠 주는 DHCP 역할도 하므로, 오래 꺼져 있으면 새로 켠 장비는 IP 를 받지 못합니다.',
      terms: ['router', 'gateway', 'nat'], labs: ['lab5-router-gateway', 'lab7-dhcp'],
    },
    {
      id: 'isp', name: '인터넷 (통신사망)', type: 'cloud', zone: 'internet', x: 1015, y: 360, address: '',
      role: '통신사(ISP)가 운영하는 바깥 네트워크입니다. 수많은 라우터를 거쳐 전 세계 서버로 이어집니다.',
      impact: '모든 직원이 인터넷을 못 쓰지만 사무실 안 통신은 됩니다. 회사가 고칠 수 없는 구간이라 통신사에 문의합니다.',
      terms: ['isp'], labs: [],
    },
    {
      id: 'web', name: '외부 웹사이트', type: 'server', zone: 'internet', x: 1015, y: 150, address: 'www.example.com / 198.51.100.20',
      role: '인터넷 어딘가에 있는 다른 회사의 웹 서버입니다.',
      impact: '이 웹사이트만 열리지 않습니다. 사무실 네트워크 문제는 아닙니다.',
      terms: [], labs: ['lab8-dns'],
    },
  ],
  links: [
    { id: 'pc1-sw', a: 'pc1', b: 'sw', kind: 'wired', label: '랜선' },
    { id: 'pc2-sw', a: 'pc2', b: 'sw', kind: 'wired', label: '랜선' },
    { id: 'printer-sw', a: 'printer', b: 'sw', kind: 'wired', label: '랜선' },
    { id: 'ap-sw', a: 'ap', b: 'sw', kind: 'wired', label: '랜선' },
    { id: 'laptop-ap', a: 'laptop', b: 'ap', kind: 'wireless', label: 'Wi-Fi' },
    { id: 'sw-router', a: 'sw', b: 'router', kind: 'wired', label: '랜선' },
    {
      id: 'router-isp', a: 'router', b: 'isp', kind: 'wan', label: 'WAN (인터넷 회선)',
      downHint: '공유기의 WAN(인터넷) 표시등이 꺼져 있을 것입니다. WAN 포트 랜선과 통신사 모뎀, 회선 상태를 확인해야 합니다.',
    },
    { id: 'isp-web', a: 'isp', b: 'web', kind: 'wan', label: '' },
  ],
  flows: [
    {
      id: 'pc1-web', title: 'PC 1 → 인터넷 웹사이트', from: 'pc1', to: 'web',
      summary: '직원이 브라우저로 회사 밖 웹사이트를 엽니다.',
      hops: [
        { device: 'pc1', request: '브라우저로 www.example.com(198.51.100.20)을 엽니다. 목적지는 내 네트워크(192.168.0.x) 밖이므로 기본 게이트웨이인 공유기(192.168.0.1)에게 맡깁니다.', response: '응답을 받아 웹 페이지를 화면에 표시합니다. 통신 성공입니다.' },
        { device: 'sw', request: '받는 장비의 MAC 주소가 공유기이므로 공유기와 연결된 포트로만 내보냅니다.', response: '받는 장비의 MAC 주소가 PC 1 이므로 PC 1 포트로만 내보냅니다.' },
        { device: 'router', request: '보낸 주소 192.168.0.11(사설 IP)을 공유기의 공인 IP 203.0.113.10 으로 바꾸고(NAT), 누가 보냈는지 NAT 표에 적은 뒤 WAN 포트로 인터넷에 내보냅니다.', response: '203.0.113.10 으로 돌아온 응답을 NAT 표에서 찾아 받는 주소를 192.168.0.11(PC 1)로 되돌리고 사무실 쪽으로 보냅니다.' },
        { device: 'isp', request: '통신사 라우터들이 목적지 IP 198.51.100.20 을 보고 여러 구간을 거쳐 웹 서버까지 전달합니다.', response: '받는 주소가 우리 공유기의 공인 IP 203.0.113.10 이므로 우리 회사 회선으로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다. 웹 서버에게 보낸 쪽은 PC 1 이 아니라 공유기의 공인 IP 203.0.113.10 으로 보입니다.', response: '웹 페이지를 담은 응답을 203.0.113.10 으로 보냅니다.' },
      ],
    },
    {
      id: 'pc1-printer', title: 'PC 1 → 프린터', from: 'pc1', to: 'printer',
      summary: '직원이 사무실 프린터로 문서를 인쇄합니다.',
      compareNote: 'PC 1 → 인터넷 경로와 비교해 보세요. 같은 네트워크 안이라 공유기와 인터넷을 전혀 거치지 않습니다.',
      hops: [
        { device: 'pc1', request: '인쇄를 누릅니다. 프린터 192.168.0.50 은 같은 네트워크(192.168.0.x)라서 게이트웨이에 맡기지 않고 프린터에게 바로 보냅니다.', response: '프린터의 "작업 받음" 응답이 도착해 인쇄 대기열에 완료로 표시됩니다. 통신 성공입니다.' },
        { device: 'sw', request: '받는 장비의 MAC 주소가 프린터이므로 프린터 포트로만 내보냅니다. 공유기 쪽으로는 보내지 않습니다.', response: '받는 장비의 MAC 주소가 PC 1 이므로 PC 1 포트로 내보냅니다.' },
        { device: 'printer', request: '인쇄 작업을 받아 종이에 출력합니다.', response: '작업을 받았다는 응답을 PC 1(192.168.0.11)로 보냅니다.' },
      ],
    },
    {
      id: 'laptop-web', title: '노트북(Wi-Fi) → 인터넷 웹사이트', from: 'laptop', to: 'web',
      summary: '무선으로 붙은 노트북이 회사 밖 웹사이트를 엽니다.',
      compareNote: 'PC 1 → 인터넷 경로와 비교하면 앞쪽에 AP 하나가 더 있을 뿐, 공유기부터는 같은 길입니다.',
      hops: [
        { device: 'laptop', request: 'Wi-Fi 로 연결된 노트북도 공유기에게 받은 IP 192.168.0.101 을 씁니다. 목적지가 사무실 밖이므로 기본 게이트웨이(공유기)에게 맡깁니다.', response: '응답을 받아 웹 페이지를 화면에 표시합니다. 통신 성공입니다.' },
        { device: 'ap', request: '전파로 받은 데이터를 랜선 신호로 바꿔 스위치로 보냅니다. 어디로 갈지는 정하지 않습니다.', response: '스위치에서 온 응답을 전파로 바꿔 노트북에 보냅니다.' },
        { device: 'sw', request: '받는 장비의 MAC 주소가 공유기이므로 공유기 포트로 내보냅니다.', response: '노트북의 MAC 주소는 AP 포트 쪽에서 배웠으므로 AP 포트로 내보냅니다.' },
        { device: 'router', request: '보낸 주소 192.168.0.101 을 공인 IP 203.0.113.10 으로 바꾸고(NAT) 인터넷으로 내보냅니다.', response: 'NAT 표를 보고 받는 주소를 192.168.0.101(노트북)로 되돌려 사무실 쪽으로 보냅니다.' },
        { device: 'isp', request: '통신사 라우터들이 웹 서버까지 전달합니다.', response: '공인 IP 203.0.113.10 인 우리 회사 회선으로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다. 보낸 쪽은 역시 공유기의 공인 IP 로 보입니다.', response: '웹 페이지를 담은 응답을 203.0.113.10 으로 보냅니다.' },
      ],
    },
    {
      id: 'laptop-printer', title: '노트북(Wi-Fi) → 프린터', from: 'laptop', to: 'printer',
      summary: '무선으로 붙은 노트북에서 사무실 프린터로 인쇄합니다.',
      compareNote: '무선 장비도 AP 를 지나면 유선 장비와 같은 내부 네트워크입니다. 그래서 인쇄도 공유기를 거치지 않습니다.',
      hops: [
        { device: 'laptop', request: '프린터 192.168.0.50 은 같은 네트워크이므로 바로 보냅니다.', response: '"작업 받음" 응답이 도착했습니다. 통신 성공입니다.' },
        { device: 'ap', request: '전파로 받은 데이터를 랜선 신호로 바꿔 스위치로 보냅니다.', response: '응답을 전파로 바꿔 노트북에 보냅니다.' },
        { device: 'sw', request: '받는 장비의 MAC 주소가 프린터이므로 프린터 포트로만 내보냅니다.', response: '노트북 MAC 이 있는 AP 포트로 내보냅니다.' },
        { device: 'printer', request: '인쇄 작업을 받아 출력합니다.', response: '작업을 받았다는 응답을 노트북(192.168.0.101)으로 보냅니다.' },
      ],
    },
  ],
  checklist: [
    {
      id: 'predict-web', stage: 'predict', type: 'pick',
      question: 'PC 1 에서 인터넷 웹사이트를 열 때, 출발지와 목적지를 빼고 중간에 거치는 장비를 모두 고르세요.',
      choices: ['sw', 'ap', 'router', 'isp', 'printer'],
      answer: ['sw', 'router', 'isp'],
      hint: '사무실 밖으로 나가려면 "관문"을 지나야 하고, 관문 밖에는 회사가 관리하지 않는 구간이 있습니다. AP 는 무선 장비만 씁니다.',
      explain: 'PC 1 → 스위치 → 공유기 → 인터넷(통신사망) → 웹사이트 순서입니다. 유선 PC 는 AP 를 지나지 않습니다.',
    },
    {
      id: 'predict-printer', stage: 'predict', type: 'pick',
      question: 'PC 1 에서 프린터로 인쇄할 때 중간에 거치는 장비를 모두 고르세요.',
      choices: ['sw', 'ap', 'router', 'isp'],
      answer: ['sw'],
      hint: '프린터 주소 192.168.0.50 과 PC 1 주소 192.168.0.11 은 같은 네트워크입니다. 공유기는 "밖으로 나갈 때"만 거칩니다.',
      explain: '같은 내부 네트워크라서 스위치만 거칩니다. 그래서 인터넷이 끊겨도 인쇄는 됩니다.',
    },
    {
      id: 'trace-web', stage: 'trace', type: 'task',
      text: '"통신 경로" 탭에서 [PC 1 → 인터넷 웹사이트]를 골라 "다음"을 눌러 응답이 PC 1 에 도착하는 마지막 단계까지 따라가세요.',
      goal: { trace: 'pc1-web', ok: true },
    },
    {
      id: 'trace-printer', stage: 'trace', type: 'task',
      text: '[PC 1 → 프린터]도 마지막 단계까지 따라가세요. 위 경로와 달리 공유기를 지나지 않는 것을 확인합니다.',
      goal: { trace: 'pc1-printer', ok: true },
    },
    {
      id: 'cut-wan', stage: 'diagnose', type: 'task',
      text: '장애를 만들어 봅니다. 구성도에서 공유기와 인터넷 사이 선(WAN)을 클릭하고 "이 연결 끊기"를 누르세요.',
      goal: { linkDown: 'router-isp' },
    },
    {
      id: 'guess-fault', stage: 'diagnose', type: 'pick', single: true,
      question: '직원들이 "인터넷이 안 돼요"라고 합니다. 경로를 보기 전에, 가장 먼저 확인할 장비를 하나 고르세요.',
      choices: ['pc1', 'sw', 'ap', 'router', 'printer'],
      answer: ['router'],
      hint: '한 사람이 아니라 "모든 직원"이 인터넷만 안 됩니다. 모두가 함께 지나는 인터넷 쪽 관문은 어디였나요?',
      explain: '모든 사람이 동시에 인터넷만 안 되면 공통 관문인 공유기의 WAN(인터넷) 쪽을 먼저 봅니다. 공유기 WAN 표시등과 관리 화면의 인터넷 연결 상태를 확인합니다.',
    },
    {
      id: 'trace-web-fail', stage: 'diagnose', type: 'task',
      text: '선이 끊긴 상태에서 [PC 1 → 인터넷 웹사이트]를 다시 따라가 어디에서, 왜 멈추는지 마지막 단계까지 확인하세요.',
      goal: { trace: 'pc1-web', ok: false, linkDown: 'router-isp' },
    },
    {
      id: 'trace-printer-ok', stage: 'diagnose', type: 'task',
      text: '인터넷이 끊긴 그대로 [PC 1 → 프린터]를 따라가 인쇄는 여전히 되는지 확인하세요.',
      goal: { trace: 'pc1-printer', ok: true, linkDown: 'router-isp' },
    },
  ],
};

const DEPARTMENTS_SCENARIO = {
  id: 'departments',
  ready: true,
  title: '부서가 여러 개인 회사',
  summary: '사무실 PC, 사내 서버, 손님 Wi-Fi 를 VLAN 으로 나눈 회사의 예시입니다. 같은 스위치를 써도 VLAN 이 다르면 서로 다른 네트워크가 됩니다.',
  focus: '서로 다른 VLAN 사이 통신이 어디서 라우팅되는지, 손님 Wi-Fi 에서 사내 서버로 가는 통신이 어디서 막히는지 봅니다.',
  finishText: 'VLAN 사이 통신은 L3 코어 스위치가 라우팅하고, 바로 그 자리에서 ACL 로 손님 VLAN 이 서버 VLAN 에 가지 못하게 막는다는 것을 확인했습니다. 규칙 하나가 꺼지면 손님도 사내 서버에 닿는다는 것도 보았습니다.',
  viewBox: [0, 0, 1300, 760],
  zones: [
    { id: 'company', label: '회사 내부', x: 20, y: 20, width: 1000, height: 720, tone: 'inside' },
    { id: 'vlan10', label: '사무실 VLAN 10', x: 40, y: 60, width: 330, height: 230, tone: 'office' },
    { id: 'vlan30', label: '손님 Wi-Fi VLAN 30', x: 40, y: 450, width: 440, height: 280, tone: 'guest' },
    { id: 'vlan20', label: '서버 VLAN 20', x: 510, y: 450, width: 330, height: 280, tone: 'server' },
    { id: 'internet', label: '인터넷', x: 1040, y: 20, width: 240, height: 720, tone: 'outside' },
  ],
  devices: [
    {
      id: 'pc', name: '사무실 PC', type: 'pc', zone: 'vlan10', x: 160, y: 170, address: '192.168.10.21',
      role: '영업팀 직원의 PC 입니다. 액세스 스위치의 VLAN 10 포트에 꽂혀 있습니다.',
      impact: '이 직원 한 명만 영향을 받습니다.',
      terms: ['vlan'], labs: ['lab9-vlan-trunk'],
    },
    {
      id: 'sw', name: '액세스 스위치', type: 'switch', zone: 'company', x: 400, y: 330, address: '',
      role: '직원 자리와 AP 가 꽂히는 스위치입니다. 포트마다 VLAN 을 정해 사무실 PC 는 VLAN 10, 손님 Wi-Fi 는 VLAN 30 으로 나누고, L3 스위치와는 트렁크 한 가닥으로 잇습니다.',
      impact: '사무실 PC 와 손님 Wi-Fi 가 모두 끊깁니다. L3 스위치에 직접 꽂힌 사내 서버는 살아 있습니다.',
      terms: ['switch', 'vlan', 'trunk'], labs: ['lab9-vlan-trunk', 'lab4-mac-table'],
    },
    {
      id: 'ap', name: '무선 AP', type: 'ap', zone: 'vlan30', x: 380, y: 600, address: '',
      role: '손님용 Wi-Fi(이름 "Guest")를 만들고, 여기에 붙은 기기를 VLAN 30 에 넣습니다.',
      impact: '손님 Wi-Fi 만 끊깁니다. 직원 PC 와 서버는 그대로입니다.',
      terms: ['ap', 'wireless'], labs: [],
    },
    {
      id: 'phone', name: '손님 휴대폰', type: 'phone', zone: 'vlan30', x: 160, y: 600, address: '192.168.30.57',
      role: '회의하러 온 손님의 휴대폰입니다. 손님 Wi-Fi 에 붙어 VLAN 30 주소를 받았습니다.',
      impact: '이 손님 한 명만 영향을 받습니다.',
      terms: ['wireless'], labs: [],
    },
    {
      id: 'l3', name: 'L3 코어 스위치', type: 'l3switch', zone: 'company', x: 675, y: 330, address: '게이트웨이 .10.1, .20.1, .30.1',
      role: 'VLAN 마다 게이트웨이 주소(192.168.10.1, 192.168.20.1, 192.168.30.1)를 갖고 VLAN 사이를 라우팅합니다. 손님 VLAN 에서 서버 VLAN 으로 가는 패킷을 막는 ACL 도 여기에 걸려 있습니다.',
      impact: 'VLAN 사이 통신과 인터넷이 모두 끊깁니다. 같은 VLAN 안의 통신만 남습니다.',
      terms: ['l3switch', 'acl', 'gateway'], labs: ['lab9-vlan-trunk', 'lab10-static-routing'],
    },
    {
      id: 'server', name: '사내 서버', type: 'server', zone: 'vlan20', x: 675, y: 600, address: '192.168.20.10',
      role: '사내 파일과 업무 프로그램이 있는 서버입니다. 직원만 써야 하므로 서버 전용 VLAN 20 에 둡니다.',
      impact: '직원들이 사내 파일과 업무 프로그램을 못 씁니다. 인터넷은 됩니다.',
      terms: ['vlan'], labs: ['lab8-dns'],
    },
    {
      id: 'fw', name: '인터넷 방화벽', type: 'firewall', zone: 'company', x: 905, y: 330, address: '외부 203.0.113.30',
      role: '회사와 인터넷 사이 관문입니다. 사설 IP 를 공인 IP 로 바꾸고(NAT), 밖에서 먼저 들어오는 연결은 막습니다.',
      impact: '모든 VLAN 이 인터넷을 못 씁니다. 사내 서버 접속은 L3 스위치에서 끝나므로 계속 됩니다.',
      terms: ['firewall', 'nat'], labs: ['lab5-router-gateway'],
    },
    {
      id: 'isp', name: '인터넷', type: 'cloud', zone: 'internet', x: 1160, y: 330, address: '',
      role: '통신사가 운영하는 바깥 네트워크입니다.', impact: '모든 VLAN 이 인터넷을 못 쓰지만 사내 통신은 됩니다.',
      terms: ['isp'], labs: [],
    },
    {
      id: 'web', name: '외부 웹사이트', type: 'server', zone: 'internet', x: 1160, y: 130, address: 'www.example.com',
      role: '인터넷의 다른 회사 웹 서버입니다.', impact: '이 웹사이트만 열리지 않습니다.',
      terms: [], labs: ['lab8-dns'],
    },
  ],
  links: [
    { id: 'pc-sw', a: 'pc', b: 'sw', kind: 'wired', label: 'VLAN 10' },
    { id: 'phone-ap', a: 'phone', b: 'ap', kind: 'wireless', label: 'Wi-Fi' },
    { id: 'ap-sw', a: 'ap', b: 'sw', kind: 'wired', label: 'VLAN 30' },
    { id: 'sw-l3', a: 'sw', b: 'l3', kind: 'trunk', label: '트렁크 (10, 30)', downHint: '트렁크 양쪽 포트의 링크 표시등과 "허용 VLAN 목록"을 확인합니다.' },
    { id: 'server-l3', a: 'server', b: 'l3', kind: 'wired', label: 'VLAN 20' },
    { id: 'l3-fw', a: 'l3', b: 'fw', kind: 'wired', label: '랜선' },
    { id: 'fw-isp', a: 'fw', b: 'isp', kind: 'wan', label: 'WAN', downHint: '방화벽의 WAN 표시등과 통신사 회선을 확인합니다.' },
    { id: 'isp-web', a: 'isp', b: 'web', kind: 'wan', label: '' },
  ],
  policies: [
    {
      id: 'guest-block', at: 'l3', name: 'ACL GUEST-BLOCK', summary: '손님 VLAN 30 → 서버 VLAN 20 차단',
      fromZones: ['vlan30'], toZones: ['vlan20'],
      reason: 'ACL 규칙 GUEST-BLOCK 에 걸렸습니다. 출발지가 손님 VLAN 30(192.168.30.0/24)이고 목적지가 서버 VLAN 20(192.168.20.0/24)이면 버리도록 적혀 있습니다.',
      hint: '의도한 차단입니다. 손님이 사내 서버를 보면 안 되기 때문입니다. 만약 직원이 막힌다면 ACL 의 출발지 대역과 규칙 순서를 확인합니다.',
    },
  ],
  flows: [
    {
      id: 'pc-server', title: '사무실 PC → 사내 서버', from: 'pc', to: 'server',
      summary: '직원이 사내 서버의 공유 폴더를 엽니다.',
      hops: [
        { device: 'pc', request: '서버 192.168.20.10 은 내 VLAN(192.168.10.x)이 아니므로 기본 게이트웨이 192.168.10.1(L3 스위치)에게 맡깁니다.', response: '공유 폴더 목록이 열립니다. 통신 성공입니다.' },
        { device: 'sw', request: 'VLAN 10 포트로 들어온 프레임에 "VLAN 10" 꼬리표를 붙여 트렁크로 L3 스위치에 보냅니다.', response: '트렁크로 온 "VLAN 10" 프레임의 꼬리표를 떼고 사무실 PC 포트로 내보냅니다.' },
        { device: 'l3', tag: 'VLAN 10 → 20 라우팅', request: '목적지가 VLAN 20 네트워크이므로 VLAN 20 쪽으로 라우팅합니다. 출발지가 손님 VLAN 이 아니라 ACL 에 걸리지 않습니다.', response: '서버 응답을 VLAN 20 에서 VLAN 10 으로 라우팅해 트렁크로 보냅니다.' },
        { device: 'server', request: '요청을 받았습니다.', response: '공유 폴더 목록을 담아 응답합니다.' },
      ],
    },
    {
      id: 'guest-web', title: '손님 휴대폰 → 인터넷', from: 'phone', to: 'web',
      summary: '손님이 Wi-Fi 로 인터넷을 씁니다.',
      hops: [
        { device: 'phone', request: '목적지가 밖이므로 게이트웨이 192.168.30.1(L3 스위치)에게 맡깁니다.', response: '웹 페이지가 열립니다. 손님도 인터넷은 쓸 수 있습니다.' },
        { device: 'ap', request: '전파로 받은 데이터를 VLAN 30 으로 표시해 스위치로 보냅니다.', response: '응답을 전파로 손님 휴대폰에 보냅니다.' },
        { device: 'sw', request: '"VLAN 30" 꼬리표를 붙여 트렁크로 보냅니다.', response: '꼬리표를 떼고 AP 포트로 보냅니다.' },
        { device: 'l3', tag: 'ACL 검사 통과', request: '목적지가 인터넷이므로 방화벽 쪽으로 보냅니다. ACL 은 서버 VLAN 으로 가는 것만 막으므로 통과합니다.', response: '응답을 VLAN 30 으로 라우팅해 트렁크로 보냅니다.' },
        { device: 'fw', tag: 'NAT', request: '사설 IP 192.168.30.57 을 공인 IP 203.0.113.30 으로 바꿔 인터넷으로 보냅니다.', response: 'NAT 표를 보고 받는 주소를 손님 휴대폰으로 되돌립니다.' },
        { device: 'isp', request: '웹 서버까지 전달합니다.', response: '회사 공인 IP 로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다.', response: '웹 페이지를 보냅니다.' },
      ],
    },
    {
      id: 'guest-server', title: '손님 휴대폰 → 사내 서버', from: 'phone', to: 'server', expect: 'blocked',
      summary: '손님이 사내 서버 주소로 접속을 시도합니다.',
      hops: [
        { device: 'phone', request: '사내 서버 192.168.20.10 으로 접속을 시도합니다. 다른 네트워크이므로 게이트웨이(L3 스위치)에게 맡깁니다.', response: '서버의 응답을 받았습니다. (규칙이 꺼져 있어서 손님이 서버에 닿았습니다!)' },
        { device: 'ap', request: '전파로 받은 데이터를 VLAN 30 으로 표시해 스위치로 보냅니다.', response: '응답을 손님 휴대폰에 보냅니다.' },
        { device: 'sw', request: '"VLAN 30" 꼬리표를 붙여 트렁크로 보냅니다.', response: '꼬리표를 떼고 AP 포트로 보냅니다.' },
        { device: 'l3', tag: 'ACL 없이 라우팅', request: 'ACL 이 꺼져 있어 손님 VLAN 30 의 패킷을 그대로 서버 VLAN 20 으로 라우팅합니다.', response: '응답을 VLAN 30 으로 라우팅합니다.' },
        { device: 'server', request: '손님의 요청이 서버까지 들어왔습니다. 서버에 취약점이 있다면 공격받을 수 있습니다.', response: '응답합니다.' },
      ],
    },
    {
      id: 'pc-web', title: '사무실 PC → 인터넷', from: 'pc', to: 'web',
      summary: '직원이 회사 밖 웹사이트를 엽니다.',
      compareNote: '사내 서버로 갈 때는 L3 스위치에서 끝나지만, 인터넷으로 갈 때는 방화벽까지 갑니다.',
      hops: [
        { device: 'pc', request: '목적지가 밖이므로 게이트웨이 192.168.10.1(L3 스위치)에게 맡깁니다.', response: '웹 페이지가 열립니다. 통신 성공입니다.' },
        { device: 'sw', request: '"VLAN 10" 꼬리표를 붙여 트렁크로 보냅니다.', response: '꼬리표를 떼고 사무실 PC 포트로 보냅니다.' },
        { device: 'l3', request: '목적지가 인터넷이므로 방화벽 쪽으로 라우팅합니다.', response: '응답을 VLAN 10 으로 라우팅합니다.' },
        { device: 'fw', tag: 'NAT', request: '사설 IP 를 공인 IP 203.0.113.30 으로 바꿔 인터넷으로 보냅니다.', response: 'NAT 표를 보고 사무실 PC 로 되돌립니다.' },
        { device: 'isp', request: '웹 서버까지 전달합니다.', response: '회사 공인 IP 로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다.', response: '웹 페이지를 보냅니다.' },
      ],
    },
  ],
  checklist: [
    {
      id: 'route-point', stage: 'predict', type: 'pick', single: true,
      question: '사무실 PC(VLAN 10)에서 사내 서버(VLAN 20)로 갈 때, 서로 다른 VLAN 사이를 이어 주는(라우팅하는) 장비를 고르세요.',
      choices: ['ap', 'sw', 'l3', 'fw'], answer: ['l3'],
      hint: 'VLAN 이 다르면 네트워크가 다른 것입니다. 각 VLAN 의 게이트웨이 주소를 가진 장비가 네트워크 사이를 잇습니다.',
      explain: 'L3 코어 스위치가 VLAN 마다 게이트웨이 주소를 갖고 VLAN 사이를 라우팅합니다. 액세스 스위치는 VLAN 을 나누기만 할 뿐 잇지는 못합니다.',
    },
    {
      id: 'block-point', stage: 'predict', type: 'pick', single: true,
      question: '손님 휴대폰에서 사내 서버로 가는 통신은 어느 장비에서 막힐까요?',
      choices: ['ap', 'sw', 'l3', 'fw', 'server'], answer: ['l3'],
      hint: '서버로 가려면 VLAN 30 에서 VLAN 20 으로 넘어가야 합니다. 넘어가는 바로 그 장비에서 검사하는 것이 가장 효율적입니다. 방화벽은 인터넷 쪽 경계에 있습니다.',
      explain: 'VLAN 을 넘어가는 지점인 L3 스위치에 ACL 을 걸어 막습니다. 인터넷 방화벽은 내부 VLAN 사이 통신이 지나가지 않는 곳이라 여기서는 막을 수 없습니다.',
    },
    { id: 'trace-pc-server', stage: 'trace', type: 'task', text: '[사무실 PC → 사내 서버]를 마지막 단계까지 따라가세요. L3 스위치에서 "VLAN 10 → 20 라우팅"이 일어나는 것을 봅니다.', goal: { trace: 'pc-server', ok: true } },
    { id: 'trace-guest-server', stage: 'trace', type: 'task', text: '[손님 휴대폰 → 사내 서버]를 따라가 어디서, 어떤 규칙 때문에 막히는지 확인하세요.', goal: { trace: 'guest-server', ok: false, blockedBy: 'guest-block' } },
    { id: 'trace-guest-web', stage: 'trace', type: 'task', text: '[손님 휴대폰 → 인터넷]도 따라가 손님이 인터넷은 쓸 수 있는지 확인하세요.', goal: { trace: 'guest-web', ok: true } },
    { id: 'rule-off', stage: 'diagnose', type: 'task', text: '보안 실험입니다. L3 코어 스위치를 클릭해 "ACL GUEST-BLOCK" 규칙을 꺼 보세요.', goal: { ruleOff: 'guest-block' } },
    { id: 'trace-rule-off', stage: 'diagnose', type: 'task', text: '규칙이 꺼진 상태에서 [손님 휴대폰 → 사내 서버]를 따라가 보세요. 손님이 서버까지 닿는 것이 왜 위험한지 생각해 봅니다.', goal: { trace: 'guest-server', ok: true, ruleOff: 'guest-block' } },
    { id: 'rule-on', stage: 'diagnose', type: 'task', text: '규칙을 다시 켜고 [손님 휴대폰 → 사내 서버]가 다시 막히는지 확인하세요.', goal: { trace: 'guest-server', ok: false, blockedBy: 'guest-block' } },
  ],
};

const BRANCH_SCENARIO = {
  id: 'branch',
  ready: true,
  title: '본사와 지사가 있는 회사',
  summary: '본사에 사내 서버가 있고, 다른 도시 지사에는 직원 PC 가 있는 회사의 예시입니다. 두 곳은 전용선 없이 인터넷으로만 이어져 있습니다.',
  focus: '지사 PC 가 인터넷 구간의 사이트 간 VPN 터널을 통해 본사 서버에 접속하는 흐름과, 인터넷 웹사이트로 바로 나가는 흐름을 비교합니다.',
  finishText: '지사에서 본사 서버로 가는 통신은 인터넷을 지나지만 VPN 터널 안에서 암호화되어 지나고, 인터넷 웹사이트로 가는 통신은 터널을 쓰지 않는다는 것을 확인했습니다. 그래서 터널이 끊기면 "본사만 안 되고 인터넷은 되는" 증상이 생깁니다.',
  viewBox: [0, 0, 1300, 760],
  zones: [
    { id: 'branch', label: '지사 (192.168.20.0/24)', x: 20, y: 40, width: 540, height: 690, tone: 'inside' },
    { id: 'internet', label: '인터넷', x: 575, y: 40, width: 170, height: 690, tone: 'outside' },
    { id: 'hq', label: '본사 (192.168.10.0/24)', x: 760, y: 40, width: 520, height: 690, tone: 'server' },
  ],
  devices: [
    {
      id: 'bpc', name: '지사 PC', type: 'pc', zone: 'branch', x: 110, y: 430, address: '192.168.20.11',
      role: '지사 직원이 쓰는 PC 입니다. 본사 업무 프로그램을 써야 합니다.', impact: '이 직원 한 명만 영향을 받습니다.',
      terms: ['lan'], labs: ['lab2-ip-ping'],
    },
    {
      id: 'bsw', name: '지사 스위치', type: 'switch', zone: 'branch', x: 280, y: 430, address: '',
      role: '지사 장비를 모아 지사 VPN 라우터와 잇습니다.', impact: '지사 전체가 본사와 인터넷 모두에 접속하지 못합니다.',
      terms: ['switch'], labs: ['lab1-cabling'],
    },
    {
      id: 'bvpn', name: '지사 VPN 라우터', type: 'vpn', zone: 'branch', x: 450, y: 430, address: '내부 192.168.20.1 / 외부 198.51.100.40',
      role: '지사의 인터넷 관문이자 VPN 장비입니다. 본사로 가는 패킷은 암호화해 터널로, 그 밖의 인터넷 통신은 NAT 로 바로 내보냅니다.',
      impact: '지사 전체가 본사에도 인터넷에도 못 나갑니다.',
      terms: ['vpn', 'router', 'gateway'], labs: ['lab5-router-gateway', 'lab10-static-routing'],
    },
    {
      id: 'isp', name: '인터넷', type: 'cloud', zone: 'internet', x: 660, y: 430, address: '',
      role: '지사와 본사를 잇는 공용 구간입니다. 누구나 지나가는 길이라 그대로 보내면 내용이 노출될 수 있습니다.', impact: '지사와 본사 사이 통신, 양쪽의 인터넷 통신이 모두 끊깁니다.',
      terms: ['isp'], labs: [],
    },
    {
      id: 'web', name: '외부 웹사이트', type: 'server', zone: 'internet', x: 660, y: 150, address: 'www.example.com',
      role: '인터넷의 다른 회사 웹 서버입니다.', impact: '이 웹사이트만 열리지 않습니다.', terms: [], labs: ['lab8-dns'],
    },
    {
      id: 'outsider', name: '외부인 노트북', type: 'laptop', zone: 'internet', x: 660, y: 630, address: '192.0.2.77',
      role: '회사와 상관없는 인터넷 사용자입니다. 본사 서버에 접속을 시도해 봅니다.', impact: '회사에는 영향이 없습니다.', terms: [], labs: [],
    },
    {
      id: 'hqfw', name: '본사 방화벽 (VPN)', type: 'firewall', zone: 'hq', x: 850, y: 430, address: '외부 203.0.113.50 / 내부 192.168.10.1',
      role: '본사의 인터넷 관문이자 VPN 장비입니다. 지사와 터널을 맺고, 터널로 오지 않은 외부 접속은 막습니다.',
      impact: '지사에서 본사 서버로 못 오고, 본사도 인터넷을 못 씁니다.',
      terms: ['firewall', 'vpn'], labs: [],
    },
    {
      id: 'hsw', name: '본사 스위치', type: 'switch', zone: 'hq', x: 1020, y: 430, address: '',
      role: '본사 장비를 모읍니다.', impact: '본사 서버에 아무도 접속하지 못합니다.', terms: ['switch'], labs: ['lab1-cabling'],
    },
    {
      id: 'server', name: '본사 서버', type: 'server', zone: 'hq', x: 1190, y: 430, address: '192.168.10.10',
      role: '본사와 지사가 함께 쓰는 업무 프로그램 서버입니다.', impact: '본사와 지사 모두 업무 프로그램을 못 씁니다.', terms: [], labs: ['lab8-dns'],
    },
  ],
  links: [
    { id: 'bpc-bsw', a: 'bpc', b: 'bsw', kind: 'wired', label: '랜선' },
    { id: 'bsw-bvpn', a: 'bsw', b: 'bvpn', kind: 'wired', label: '랜선' },
    { id: 'bvpn-isp', a: 'bvpn', b: 'isp', kind: 'wan', label: 'WAN', downHint: '지사 인터넷 회선입니다. 지사 VPN 라우터의 WAN 표시등과 통신사 회선을 확인합니다.' },
    { id: 'isp-web', a: 'isp', b: 'web', kind: 'wan', label: '' },
    { id: 'isp-outsider', a: 'isp', b: 'outsider', kind: 'wan', label: '인터넷' },
    { id: 'isp-hqfw', a: 'isp', b: 'hqfw', kind: 'wan', label: 'WAN', downHint: '본사 인터넷 회선입니다. 본사 방화벽의 WAN 표시등과 통신사 회선을 확인합니다.' },
    { id: 'hqfw-hsw', a: 'hqfw', b: 'hsw', kind: 'wired', label: '랜선' },
    { id: 'hsw-server', a: 'hsw', b: 'server', kind: 'wired', label: '랜선' },
    {
      id: 'vpn', a: 'bvpn', b: 'hqfw', kind: 'tunnel', bend: -170, label: '사이트 간 VPN 터널 (암호화)',
      downHint: '양쪽 VPN 장비의 터널 상태 화면을 봅니다. 인터넷은 되는데 터널만 안 올라오면 보통 사전 공유 키나 암호화 방식 같은 양쪽 설정이 서로 다르거나 인증서가 만료된 경우입니다.',
    },
  ],
  policies: [
    {
      id: 'hq-inbound', at: 'hqfw', name: '외부 접속 차단', summary: '인터넷 → 본사 내부 차단 (터널로 온 것만 허용)', fixed: true,
      fromZones: ['internet'], toZones: ['hq'],
      reason: '방화벽 규칙: 인터넷에서 먼저 들어오는 연결은 VPN 터널로 온 것이 아니면 모두 버립니다.',
      hint: '의도한 차단입니다. 본사 서버는 VPN 터널로 들어온 지사 사용자만 쓸 수 있습니다.',
    },
  ],
  flows: [
    {
      id: 'branch-server', title: '지사 PC → 본사 서버 (VPN)', from: 'bpc', to: 'server',
      summary: '지사 직원이 본사 서버의 업무 프로그램에 접속합니다.',
      hops: [
        { device: 'bpc', request: '본사 서버 192.168.10.10 은 내 네트워크 밖이므로 게이트웨이(지사 VPN 라우터)에게 맡깁니다.', response: '업무 화면이 열립니다. 통신 성공입니다.' },
        { device: 'bsw', request: '지사 VPN 라우터 포트로 내보냅니다.', response: '지사 PC 포트로 내보냅니다.' },
        { device: 'bvpn', tag: 'VPN 암호화', requires: 'vpn', request: '목적지가 본사 대역(192.168.10.0/24)이라 터널로 보낼 패킷입니다. 원래 패킷을 통째로 암호화하고, 겉에 "지사 공인 IP → 본사 공인 IP" 주소를 새로 붙여 인터넷으로 보냅니다.', response: '터널로 돌아온 패킷의 암호를 풀어 원래의 "본사 서버 → 지사 PC" 패킷을 꺼내 지사 안으로 보냅니다.' },
        { device: 'isp', tag: '터널 안 (내용 암호화)', request: '인터넷은 겉 주소(본사 공인 IP 203.0.113.50)만 보고 전달합니다. 안쪽 내용은 암호화되어 있어 아무도 읽을 수 없습니다.', response: '겉 주소(지사 공인 IP)를 보고 지사로 전달합니다. 역시 내용은 암호화된 상태입니다.' },
        { device: 'hqfw', tag: 'VPN 복호화', request: '터널로 온 패킷의 암호를 풀어 원래 패킷(지사 PC → 본사 서버)을 꺼냅니다. 터널로 들어온 것이라 외부 접속 차단에 걸리지 않고 본사 안으로 보냅니다.', response: '서버 응답을 다시 암호화해 터널로 지사에 보냅니다.' },
        { device: 'hsw', request: '본사 서버 포트로 내보냅니다.', response: '방화벽 포트로 내보냅니다.' },
        { device: 'server', request: '지사 PC(192.168.20.11)의 요청을 받았습니다. 서버 입장에서는 사내 PC 처럼 보입니다.', response: '업무 화면 데이터를 지사 PC 로 응답합니다.' },
      ],
    },
    {
      id: 'branch-web', title: '지사 PC → 인터넷 웹사이트', from: 'bpc', to: 'web',
      summary: '지사 직원이 회사 밖 웹사이트를 엽니다.',
      compareNote: '본사 서버로 갈 때와 달리 터널을 쓰지 않고 지사 회선으로 바로 인터넷에 나갑니다. 그래서 터널이 끊겨도 인터넷은 됩니다.',
      hops: [
        { device: 'bpc', request: '목적지가 밖이므로 게이트웨이(지사 VPN 라우터)에게 맡깁니다.', response: '웹 페이지가 열립니다. 통신 성공입니다.' },
        { device: 'bsw', request: '지사 VPN 라우터 포트로 내보냅니다.', response: '지사 PC 포트로 내보냅니다.' },
        { device: 'bvpn', tag: 'NAT (터널 안 씀)', request: '목적지가 본사 대역이 아니므로 터널에 넣지 않고, 사설 IP 를 지사 공인 IP 로 바꿔(NAT) 인터넷으로 바로 보냅니다.', response: 'NAT 표를 보고 지사 PC 로 되돌립니다.' },
        { device: 'isp', request: '웹 서버까지 전달합니다.', response: '지사 공인 IP 로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다.', response: '웹 페이지를 보냅니다.' },
      ],
    },
    {
      id: 'outsider-server', title: '외부인 → 본사 서버', from: 'outsider', to: 'server', expect: 'blocked',
      summary: '인터넷의 누군가가 본사 서버에 직접 접속을 시도합니다.',
      hops: [
        { device: 'outsider', request: '본사 공인 IP 203.0.113.50 으로 서버 접속을 시도합니다.', response: '' },
        { device: 'isp', request: '본사 공인 IP 로 전달합니다.', response: '' },
        { device: 'hqfw', request: '', response: '' },
      ],
    },
  ],
  checklist: [
    {
      id: 'predict-vpn-path', stage: 'predict', type: 'pick',
      question: '지사 PC 가 본사 서버에 접속할 때, 출발지와 목적지를 빼고 지나는 장비를 모두 고르세요.',
      choices: ['bsw', 'bvpn', 'isp', 'web', 'hqfw', 'hsw'], answer: ['bsw', 'bvpn', 'isp', 'hqfw', 'hsw'],
      hint: '두 곳 사이에 전용선이 없으니 인터넷을 지날 수밖에 없습니다. 외부 웹사이트는 목적지가 아닙니다.',
      explain: '지사 PC → 지사 스위치 → 지사 VPN 라우터 → 인터넷 → 본사 방화벽 → 본사 스위치 → 본사 서버입니다. 인터넷을 지나지만 VPN 터널 안에서 암호화된 채로 지납니다.',
    },
    {
      id: 'predict-encrypt', stage: 'predict', type: 'pick', single: true,
      question: '인터넷을 지나는 동안 내용을 엿볼 수 없게 데이터를 암호화하는 지사 쪽 장비는?',
      choices: ['bpc', 'bsw', 'bvpn', 'isp'], answer: ['bvpn'],
      hint: '사이트 간 VPN 은 직원 PC 가 아니라 지사의 관문 장비끼리 터널을 맺습니다.',
      explain: '지사 VPN 라우터가 본사로 가는 패킷을 암호화해 터널로 보내고, 본사 방화벽이 암호를 풉니다. 직원 PC 에는 따로 VPN 프로그램이 필요 없습니다.',
    },
    { id: 'trace-vpn', stage: 'trace', type: 'task', text: '[지사 PC → 본사 서버 (VPN)]를 마지막 단계까지 따라가세요. 위쪽 곡선(터널)이 켜지고, 인터넷에서 내용이 암호화된 채로 지나는 것을 봅니다.', goal: { trace: 'branch-server', ok: true } },
    { id: 'trace-web', stage: 'trace', type: 'task', text: '[지사 PC → 인터넷 웹사이트]를 따라가 터널을 쓰는지 비교하세요.', goal: { trace: 'branch-web', ok: true } },
    { id: 'trace-outsider', stage: 'trace', type: 'task', text: '[외부인 → 본사 서버]를 따라가 어디서 막히는지 확인하세요.', goal: { trace: 'outsider-server', ok: false, blockedBy: 'hq-inbound' } },
    { id: 'cut-tunnel', stage: 'diagnose', type: 'task', text: '장애를 만듭니다. 위쪽 곡선 "사이트 간 VPN 터널"을 클릭해 끊으세요.', goal: { linkDown: 'vpn' } },
    {
      id: 'guess-tunnel', stage: 'diagnose', type: 'pick', single: true,
      question: '지사에서 "본사 서버만 안 되고 인터넷은 잘 돼요"라고 합니다. 먼저 확인할 장비를 고르세요.',
      choices: ['bpc', 'bsw', 'bvpn', 'isp', 'server'], answer: ['bvpn'],
      hint: '인터넷이 된다면 지사 PC, 스위치, 지사 회선은 정상입니다. 본사로 갈 때만 쓰는 것은 무엇이었나요?',
      explain: '본사로 갈 때만 쓰는 VPN 터널을 먼저 봅니다. 지사 VPN 라우터(또는 본사 방화벽)의 터널 상태 화면에서 터널이 올라와 있는지 확인합니다.',
    },
    { id: 'trace-vpn-fail', stage: 'diagnose', type: 'task', text: '터널이 끊긴 상태에서 [지사 PC → 본사 서버 (VPN)]를 따라가 어디서, 왜 멈추는지 확인하세요.', goal: { trace: 'branch-server', ok: false, linkDown: 'vpn' } },
    { id: 'trace-web-ok', stage: 'diagnose', type: 'task', text: '같은 상태에서 [지사 PC → 인터넷 웹사이트]는 되는지 확인하세요.', goal: { trace: 'branch-web', ok: true, linkDown: 'vpn' } },
  ],
};

const SHOP_SCENARIO = {
  id: 'shop',
  ready: true,
  title: '인터넷 쇼핑몰을 운영하는 회사',
  summary: '고객이 인터넷으로 접속하는 쇼핑몰 웹 서버는 공개 구간(DMZ)에, 상품과 주문 데이터가 든 DB 는 내부망에 두는 회사의 예시입니다.',
  focus: '외부 고객이 공개 웹 서버에 접속하는 흐름과, 웹 서버가 내부 DB 에 연결하는 흐름을 나눠 봅니다. 고객이 DB 에 직접 접근하려 하면 어디서 막히는지 확인합니다.',
  finishText: '고객은 방화벽을 지나 DMZ 웹 서버까지만 오고, DB 는 웹 서버만 조회할 수 있다는 것을 확인했습니다. DB 가 멈추면 "화면은 열리는데 데이터가 없는" 증상이 생긴다는 것도 보았습니다.',
  viewBox: [0, 0, 1300, 760],
  zones: [
    { id: 'internet', label: '인터넷 (고객)', x: 20, y: 40, width: 300, height: 700, tone: 'outside' },
    { id: 'company', label: '쇼핑몰 회사', x: 340, y: 20, width: 940, height: 730, tone: 'inside' },
    { id: 'dmz', label: '공개 구간 DMZ (172.16.1.0/24)', x: 620, y: 50, width: 640, height: 250, tone: 'dmz' },
    { id: 'internal', label: '내부망 (10.0.0.0/24)', x: 620, y: 320, width: 640, height: 420, tone: 'server' },
  ],
  devices: [
    {
      id: 'customer', name: '고객 PC', type: 'pc', zone: 'internet', x: 170, y: 190, address: '192.0.2.15',
      role: '쇼핑몰에 접속하는 외부 고객입니다.', impact: '이 고객만 쇼핑몰을 못 씁니다.', terms: [], labs: [],
    },
    {
      id: 'isp', name: '인터넷', type: 'cloud', zone: 'internet', x: 170, y: 430, address: '',
      role: '고객과 쇼핑몰 회사를 잇는 바깥 네트워크입니다.', impact: '고객이 쇼핑몰에 접속하지 못합니다.', terms: ['isp'], labs: [],
    },
    {
      id: 'fw', name: '방화벽', type: 'firewall', zone: 'company', x: 470, y: 430, address: '외부 203.0.113.80',
      role: '인터넷, DMZ, 내부망 세 구역 사이에 있는 보안 장비입니다. "인터넷 → 웹 서버 443"과 "웹 서버 → DB 3306"만 허용하고 나머지는 막습니다.',
      impact: '고객이 쇼핑몰에 못 들어오고, 웹 서버도 DB 를 못 읽습니다. 내부망 안의 통신(관리자 PC → DB)은 됩니다.',
      terms: ['firewall', 'dmz'], labs: [],
    },
    {
      id: 'web', name: '쇼핑몰 웹 서버', type: 'server', zone: 'dmz', x: 800, y: 175, address: 'shop.example.com / 172.16.1.10',
      role: '고객에게 쇼핑몰 화면을 보여 주는 서버입니다. 외부에서 접속해야 하므로 DMZ 에 둡니다.',
      impact: '쇼핑몰 화면 자체가 안 열립니다.', terms: ['dmz'], labs: ['lab8-dns'],
    },
    {
      id: 'isw', name: '내부 스위치', type: 'switch', zone: 'internal', x: 800, y: 480, address: '',
      role: '내부망 장비(DB, 관리자 PC)를 모아 방화벽과 잇습니다.', impact: '웹 서버와 관리자 모두 DB 에 닿지 못합니다.',
      terms: ['switch'], labs: ['lab1-cabling'],
    },
    {
      id: 'db', name: 'DB 서버', type: 'db', zone: 'internal', x: 1110, y: 480, address: '10.0.0.20',
      role: '상품, 회원, 주문 데이터를 저장합니다. 웹 서버와 관리자 PC 만 접속할 수 있습니다.',
      impact: '쇼핑몰 화면은 열려도 상품 목록과 주문이 안 됩니다. 관리자도 통계를 못 봅니다.', terms: ['db'], labs: [],
    },
    {
      id: 'admin', name: '관리자 PC', type: 'pc', zone: 'internal', x: 1110, y: 640, address: '10.0.0.31',
      role: '쇼핑몰 운영 직원의 PC 입니다. 주문 통계를 DB 에서 직접 봅니다.', impact: '이 직원 한 명만 영향을 받습니다.', terms: [], labs: ['lab2-ip-ping'],
    },
  ],
  links: [
    { id: 'customer-isp', a: 'customer', b: 'isp', kind: 'wan', label: '인터넷' },
    { id: 'isp-fw', a: 'isp', b: 'fw', kind: 'wan', label: 'WAN', downHint: '방화벽의 WAN 표시등과 통신사 회선을 확인합니다.' },
    { id: 'fw-web', a: 'fw', b: 'web', kind: 'wired', label: 'DMZ 포트' },
    { id: 'fw-isw', a: 'fw', b: 'isw', kind: 'wired', label: '내부 포트' },
    { id: 'isw-db', a: 'isw', b: 'db', kind: 'wired', label: '랜선' },
    { id: 'isw-admin', a: 'isw', b: 'admin', kind: 'wired', label: '랜선' },
  ],
  policies: [
    {
      id: 'block-db', at: 'fw', name: '인터넷 → 내부망 차단', summary: '인터넷에서 내부망(DB)으로 오는 연결 차단',
      fromZones: ['internet'], toZones: ['internal'],
      reason: '방화벽 규칙: 인터넷에서 내부망으로 들어오는 연결은 허용 목록에 없으므로 버립니다. 허용된 것은 "인터넷 → 웹 서버 443(HTTPS)"과 "웹 서버 → DB 3306" 뿐입니다.',
      hint: '의도한 차단입니다. 고객은 웹 서버를 통해서만 데이터를 보고, DB 에 직접 닿으면 안 됩니다.',
    },
  ],
  flows: [
    {
      id: 'customer-web', title: '고객 → 쇼핑몰 웹 서버', from: 'customer', to: 'web',
      summary: '고객이 쇼핑몰 첫 화면을 엽니다.',
      hops: [
        { device: 'customer', request: 'shop.example.com 의 공인 IP 203.0.113.80 으로 HTTPS(443) 접속을 보냅니다.', response: '쇼핑몰 화면이 열립니다. 통신 성공입니다.' },
        { device: 'isp', request: '쇼핑몰 회사의 공인 IP 로 전달합니다.', response: '고객 IP 로 돌려보냅니다.' },
        { device: 'fw', tag: '443 허용', request: '허용 규칙 "인터넷 → 웹 서버 443"에 맞습니다. 공인 IP 로 온 요청의 목적지를 DMZ 웹 서버 172.16.1.10 으로 바꿔(포트 포워딩) DMZ 포트로 보냅니다.', response: '허용했던 연결의 응답이므로 그대로 통과시키고, 출발지를 다시 공인 IP 로 바꿔 고객에게 보냅니다.' },
        { device: 'web', request: '요청을 받았습니다.', response: '쇼핑몰 화면을 응답합니다.' },
      ],
    },
    {
      id: 'web-db', title: '웹 서버 → DB (상품 조회)', from: 'web', to: 'db',
      summary: '웹 서버가 화면을 만들려고 DB 에서 상품 정보를 읽습니다.',
      compareNote: '고객 요청과 달리 출발지가 인터넷이 아니라 DMZ 의 웹 서버입니다. 방화벽은 "웹 서버 → DB 3306"만 허용합니다.',
      hops: [
        { device: 'web', request: '상품 목록을 읽으려고 DB 10.0.0.20 의 3306 포트로 조회를 보냅니다. 내부망이므로 방화벽에게 맡깁니다.', response: '상품 정보를 받아 고객에게 보여 줄 화면을 만듭니다. 통신 성공입니다.' },
        { device: 'fw', tag: '3306 허용 (웹 서버만)', request: '허용 규칙 "웹 서버 → DB 3306"에 맞으므로 내부 포트로 보냅니다.', response: 'DB 응답을 DMZ 웹 서버로 보냅니다.' },
        { device: 'isw', request: 'DB 포트로 내보냅니다.', response: '방화벽 포트로 내보냅니다.' },
        { device: 'db', request: '조회 요청을 받았습니다.', response: '상품 정보를 응답합니다.' },
      ],
    },
    {
      id: 'customer-db', title: '고객 → DB 직접 접근', from: 'customer', to: 'db', expect: 'blocked',
      summary: '누군가 인터넷에서 DB 포트로 직접 접속을 시도합니다.',
      hops: [
        { device: 'customer', request: 'DB 포트 3306 으로 직접 접속을 시도합니다.', response: 'DB 응답을 받았습니다. (규칙이 꺼져 있어 외부에서 DB 에 닿았습니다!)' },
        { device: 'isp', request: '쇼핑몰 회사의 공인 IP 로 전달합니다.', response: '고객에게 돌려보냅니다.' },
        { device: 'fw', tag: '차단 규칙 꺼짐', request: '차단 규칙이 꺼져 있어 내부망으로 그대로 보냅니다.', response: '응답을 인터넷으로 보냅니다.' },
        { device: 'isw', request: 'DB 포트로 내보냅니다.', response: '방화벽 포트로 내보냅니다.' },
        { device: 'db', request: '외부 요청이 DB 까지 들어왔습니다. 비밀번호를 알아내면 고객 정보가 새어 나갈 수 있습니다.', response: '응답합니다.' },
      ],
    },
    {
      id: 'admin-db', title: '관리자 PC → DB', from: 'admin', to: 'db',
      summary: '운영 직원이 주문 통계를 봅니다.',
      compareNote: '같은 내부망 안이라 방화벽을 거치지 않고 스위치에서 끝납니다.',
      hops: [
        { device: 'admin', request: 'DB 10.0.0.20 은 같은 내부망이라 스위치로 바로 보냅니다.', response: '주문 통계 화면이 열립니다. 통신 성공입니다.' },
        { device: 'isw', request: 'DB 포트로 내보냅니다.', response: '관리자 PC 포트로 내보냅니다.' },
        { device: 'db', request: '조회 요청을 받았습니다.', response: '통계를 응답합니다.' },
      ],
    },
  ],
  checklist: [
    {
      id: 'predict-customer', stage: 'predict', type: 'pick',
      question: '고객이 쇼핑몰 화면을 열 때, 출발지와 목적지를 빼고 지나는 장비를 모두 고르세요.',
      choices: ['isp', 'fw', 'isw', 'db'], answer: ['isp', 'fw'],
      hint: '고객의 목적지는 DMZ 의 웹 서버입니다. DMZ 와 내부망은 다른 구역입니다.',
      explain: '고객 → 인터넷 → 방화벽 → 웹 서버(DMZ)입니다. 고객 요청은 내부 스위치와 DB 까지 오지 않습니다. DB 는 웹 서버가 따로 조회합니다.',
    },
    {
      id: 'predict-block', stage: 'predict', type: 'pick', single: true,
      question: '고객이 DB 에 직접 접속하려 하면 어디서 막힐까요?',
      choices: ['isp', 'fw', 'web', 'isw', 'db'], answer: ['fw'],
      hint: '인터넷에서 내부망으로 들어오려면 반드시 지나야 하는 보안 장비가 있습니다.',
      explain: '세 구역의 경계에 있는 방화벽이 "인터넷 → 내부망"을 막습니다. 그래서 DB 에는 웹 서버와 관리자만 닿습니다.',
    },
    { id: 'trace-customer', stage: 'trace', type: 'task', text: '[고객 → 쇼핑몰 웹 서버]를 마지막 단계까지 따라가세요.', goal: { trace: 'customer-web', ok: true } },
    { id: 'trace-web-db', stage: 'trace', type: 'task', text: '[웹 서버 → DB (상품 조회)]를 따라가 고객 요청과 무엇이 다른지 비교하세요.', goal: { trace: 'web-db', ok: true } },
    { id: 'trace-customer-db', stage: 'trace', type: 'task', text: '[고객 → DB 직접 접근]을 따라가 어디서, 어떤 규칙 때문에 막히는지 확인하세요.', goal: { trace: 'customer-db', ok: false, blockedBy: 'block-db' } },
    { id: 'db-off', stage: 'diagnose', type: 'task', text: '장애를 만듭니다. DB 서버를 클릭해 "장비 끄기"를 누르세요.', goal: { deviceOff: 'db' } },
    {
      id: 'guess-db', stage: 'diagnose', type: 'pick', single: true,
      question: '고객들이 "화면은 열리는데 상품 목록이 안 나와요"라고 합니다. 먼저 확인할 장비를 고르세요.',
      choices: ['isp', 'fw', 'web', 'isw', 'db'], answer: ['db'],
      hint: '화면(웹 서버)은 열립니다. 화면 안에 들어갈 데이터는 어디서 오나요?',
      explain: '화면이 열린다면 인터넷, 방화벽, 웹 서버는 정상입니다. 데이터가 오는 DB 를 먼저 봅니다. 웹 서버 오류 기록에 "DB 연결 실패"가 남아 있을 것입니다.',
    },
    { id: 'trace-web-db-fail', stage: 'diagnose', type: 'task', text: 'DB 가 꺼진 상태에서 [웹 서버 → DB (상품 조회)]를 따라가 어디서 멈추는지 확인하세요.', goal: { trace: 'web-db', ok: false, deviceOff: 'db' } },
    { id: 'trace-customer-ok', stage: 'diagnose', type: 'task', text: '같은 상태에서 [고객 → 쇼핑몰 웹 서버]는 여전히 성공하는지 확인하세요. 이것이 "화면은 열리는데 데이터만 없는" 이유입니다.', goal: { trace: 'customer-web', ok: true, deviceOff: 'db' } },
  ],
};

const CLOUD_SCENARIO = {
  id: 'cloud',
  ready: true,
  title: '클라우드를 함께 쓰는 회사',
  summary: '서비스 서버를 클라우드 VPC 에 두고, 사무실과는 사설 연결(전용 회선)로 잇는 회사의 예시입니다. VPC 안은 공개 구간과 비공개 구간으로 나눕니다.',
  focus: '고객이 인터넷으로 공개 서비스에 들어오는 경로와, 직원이 사설 연결로 내부 관리 화면에 들어가는 경로를 비교합니다.',
  finishText: '고객은 인터넷 게이트웨이와 로드 밸런서(공개 구간)를 거쳐 앱 서버에 닿고, 직원은 인터넷을 거치지 않는 사설 연결로 비공개 구간에 바로 들어간다는 것을 확인했습니다. 그래서 사설 연결이 끊기면 직원만 영향을 받습니다.',
  viewBox: [0, 0, 1300, 760],
  zones: [
    { id: 'internet', label: '인터넷', x: 20, y: 40, width: 430, height: 310, tone: 'outside' },
    { id: 'office', label: '사무실 (192.168.0.0/24)', x: 20, y: 380, width: 430, height: 360, tone: 'inside' },
    { id: 'vpc', label: '클라우드 VPC (10.0.0.0/16)', x: 470, y: 20, width: 810, height: 720, tone: 'cloud' },
    { id: 'public', label: '공개 서브넷 10.0.1.0/24', x: 495, y: 70, width: 380, height: 290, tone: 'dmz' },
    { id: 'private', label: '비공개 서브넷 10.0.2.0/24', x: 895, y: 70, width: 365, height: 650, tone: 'private' },
  ],
  devices: [
    {
      id: 'customer', name: '고객 PC', type: 'pc', zone: 'internet', x: 130, y: 200, address: '192.0.2.15',
      role: '서비스를 쓰는 외부 고객입니다.', impact: '이 고객만 서비스를 못 씁니다.', terms: [], labs: [],
    },
    {
      id: 'isp', name: '인터넷', type: 'cloud', zone: 'internet', x: 330, y: 200, address: '',
      role: '고객, 사무실, 클라우드를 잇는 바깥 네트워크입니다.', impact: '고객이 서비스에 못 들어옵니다. 직원의 사설 연결은 인터넷을 거치지 않아 영향이 없습니다.',
      terms: ['isp'], labs: [],
    },
    {
      id: 'emp', name: '직원 PC', type: 'pc', zone: 'office', x: 130, y: 560, address: '192.168.0.21',
      role: '서비스를 운영하는 직원의 PC 입니다.', impact: '이 직원 한 명만 영향을 받습니다.', terms: [], labs: ['lab2-ip-ping'],
    },
    {
      id: 'orouter', name: '사무실 라우터', type: 'router', zone: 'office', x: 330, y: 560, address: '192.168.0.1',
      role: '사무실의 관문입니다. 라우팅 표에 "10.0.0.0/16 은 사설 연결로, 나머지는 인터넷으로"가 적혀 있습니다.',
      impact: '사무실 직원이 인터넷도, 클라우드 관리 화면도 못 씁니다. 고객 서비스는 영향이 없습니다.',
      terms: ['router', 'gateway'], labs: ['lab5-router-gateway', 'lab10-static-routing'],
    },
    {
      id: 'igw', name: '인터넷 게이트웨이', type: 'gateway', zone: 'public', x: 590, y: 200, address: '',
      role: 'VPC 와 인터넷을 잇는 관문입니다. 공개 서브넷으로 가는 요청만 받아들입니다.',
      impact: '고객이 서비스에 못 들어옵니다. 직원은 사설 연결로 계속 관리할 수 있습니다.', terms: ['igw', 'subnet'], labs: [],
    },
    {
      id: 'lb', name: '로드 밸런서', type: 'lb', zone: 'public', x: 775, y: 200, address: 'app.example.com',
      role: '고객 요청을 받아 비공개 구간의 앱 서버로 나눠 보냅니다. 고객이 아는 주소는 이것뿐입니다.',
      impact: '고객 서비스가 멈춥니다. 직원의 관리 화면 접속은 로드 밸런서를 거치지 않아 됩니다.', terms: ['lb', 'subnet'], labs: [],
    },
    {
      id: 'app', name: '앱 서버', type: 'server', zone: 'private', x: 1075, y: 200, address: '10.0.2.10',
      role: '실제 서비스 화면과 관리 화면을 만드는 서버입니다. 공인 IP 가 없어 로드 밸런서와 사설 연결로만 닿습니다.',
      impact: '고객 서비스와 직원 관리 화면이 모두 멈춥니다.', terms: ['subnet'], labs: [],
    },
    {
      id: 'db', name: 'DB', type: 'db', zone: 'private', x: 1075, y: 570, address: '10.0.2.20',
      role: '서비스 데이터를 저장합니다. 앱 서버만 접속할 수 있습니다.', impact: '서비스 화면은 떠도 데이터가 안 나옵니다.', terms: ['db'], labs: [],
    },
    {
      id: 'vgw', name: '사설 연결 게이트웨이', type: 'vpn', zone: 'vpc', x: 690, y: 570, address: '사무실 대역만 허용',
      role: '사무실에서 오는 사설 연결(전용 회선)의 VPC 쪽 끝점입니다.', impact: '직원이 관리 화면에 못 들어갑니다. 고객 서비스는 영향이 없습니다.',
      terms: ['privateLine'], labs: [],
    },
  ],
  links: [
    { id: 'customer-isp', a: 'customer', b: 'isp', kind: 'wan', label: '인터넷' },
    { id: 'isp-igw', a: 'isp', b: 'igw', kind: 'wan', label: '인터넷', downHint: '클라우드 쪽 인터넷 연결입니다. 클라우드 상태 페이지와 인터넷 게이트웨이 연결 상태를 확인합니다.' },
    { id: 'igw-lb', a: 'igw', b: 'lb', kind: 'wired', label: '' },
    { id: 'lb-app', a: 'lb', b: 'app', kind: 'wired', label: '내부 전달' },
    { id: 'app-db', a: 'app', b: 'db', kind: 'wired', label: '' },
    { id: 'emp-orouter', a: 'emp', b: 'orouter', kind: 'wired', label: '랜선' },
    { id: 'orouter-isp', a: 'orouter', b: 'isp', kind: 'wan', label: '사무실 인터넷', downHint: '사무실 라우터의 WAN 표시등과 통신사 회선을 확인합니다.' },
    {
      id: 'orouter-vgw', a: 'orouter', b: 'vgw', kind: 'private', label: '사설 연결 (전용 회선)',
      downHint: '사설 연결(전용 회선) 상태를 확인합니다. 클라우드 콘솔의 연결 상태 화면과 사무실 라우터의 회선 표시등을 봅니다.',
    },
    { id: 'vgw-app', a: 'vgw', b: 'app', kind: 'wired', label: '비공개 경로' },
  ],
  policies: [
    {
      id: 'db-private', at: 'igw', name: '비공개 서브넷 진입 불가', summary: '인터넷 → 비공개 서브넷의 DB 로 가는 길 없음', fixed: true,
      fromZones: ['internet'], toDevices: ['db'],
      reason: 'DB 는 비공개 서브넷에 있어 공인 IP 가 없고, 라우팅 표에도 인터넷에서 들어오는 길이 없습니다. 인터넷 게이트웨이는 공개 서브넷으로 가는 요청만 받아들입니다.',
      hint: '의도한 구조입니다. 고객은 로드 밸런서를 거쳐 앱 서버까지만 쓸 수 있고, DB 에는 닿을 방법이 없습니다.',
    },
  ],
  flows: [
    {
      id: 'customer-service', title: '고객 → 공개 서비스', from: 'customer', to: 'app',
      summary: '고객이 app.example.com 서비스를 씁니다.',
      hops: [
        { device: 'customer', request: 'app.example.com(로드 밸런서의 공개 주소)으로 접속합니다.', response: '서비스 화면이 열립니다. 통신 성공입니다.' },
        { device: 'isp', request: '클라우드 회사 네트워크로 전달합니다.', response: '고객에게 돌려보냅니다.' },
        { device: 'igw', tag: '공개 구간 입구', request: 'VPC 의 관문입니다. 목적지가 공개 서브넷의 로드 밸런서이므로 들여보냅니다.', response: '응답을 인터넷으로 내보냅니다.' },
        { device: 'lb', tag: '공개 → 비공개 전달', request: '고객 요청을 받아 비공개 서브넷의 앱 서버 중 한 대(10.0.2.10)로 넘깁니다. 고객은 앱 서버 주소를 모릅니다.', response: '앱 서버의 응답을 고객에게 돌려줍니다.' },
        { device: 'app', request: '요청을 받았습니다. 앱 서버는 로드 밸런서에서 온 요청만 받도록 설정되어 있습니다.', response: '서비스 화면을 만들어 로드 밸런서에 응답합니다.' },
      ],
    },
    {
      id: 'employee-admin', title: '직원 → 내부 관리 화면 (사설 연결)', from: 'emp', to: 'app',
      summary: '직원이 앱 서버의 관리 화면에 들어갑니다.',
      compareNote: '고객 경로와 달리 인터넷과 공개 구간을 전혀 거치지 않고, 전용 회선으로 비공개 구간에 바로 들어갑니다.',
      hops: [
        { device: 'emp', request: '관리 화면 주소 10.0.2.10 은 VPC 의 사설 IP 입니다. 게이트웨이(사무실 라우터)에게 맡깁니다.', response: '관리 화면이 열립니다. 통신 성공입니다.' },
        { device: 'orouter', tag: '사설 연결 선택', request: '라우팅 표에 "10.0.0.0/16 은 사설 연결로"가 적혀 있어 인터넷이 아닌 전용 회선으로 보냅니다.', response: '응답을 직원 PC 로 보냅니다.' },
        { device: 'vgw', request: '사설 연결로 들어온 패킷을 VPC 안으로 넣습니다. 출발지가 사무실 대역이라 허용합니다.', response: '응답을 사설 연결로 사무실에 보냅니다.' },
        { device: 'app', request: '사무실 대역(192.168.0.0/24)에서 온 관리 접속이라 허용합니다.', response: '관리 화면을 응답합니다.' },
      ],
    },
    {
      id: 'app-db', title: '앱 서버 → DB', from: 'app', to: 'db',
      summary: '앱 서버가 서비스 데이터를 DB 에서 읽습니다.',
      compareNote: '같은 비공개 구간 안의 통신이라 인터넷이나 사무실과 상관없이 됩니다.',
      hops: [
        { device: 'app', request: '같은 비공개 서브넷의 DB 10.0.2.20 으로 조회를 보냅니다.', response: '데이터를 받아 화면을 만듭니다. 통신 성공입니다.' },
        { device: 'db', request: '앱 서버의 조회를 받았습니다.', response: '데이터를 응답합니다.' },
      ],
    },
    {
      id: 'customer-db', title: '고객 → DB 직접 접근', from: 'customer', to: 'db', expect: 'blocked',
      summary: '누군가 인터넷에서 DB 에 직접 닿으려고 합니다.',
      hops: [
        { device: 'customer', request: 'DB 의 주소 10.0.2.20 으로 접속을 시도합니다. 하지만 사설 IP 라 인터넷에서는 클라우드 쪽 공인 주소로 보낼 수밖에 없습니다.', response: '' },
        { device: 'isp', request: '클라우드 회사 네트워크로 전달합니다.', response: '' },
        { device: 'igw', request: '', response: '' },
      ],
    },
  ],
  checklist: [
    {
      id: 'predict-customer', stage: 'predict', type: 'pick',
      question: '고객이 공개 서비스를 쓸 때, 출발지와 목적지(앱 서버)를 빼고 지나는 장비를 모두 고르세요.',
      choices: ['isp', 'igw', 'lb', 'orouter', 'vgw', 'db'], answer: ['isp', 'igw', 'lb'],
      hint: '고객은 인터넷으로 들어오고, VPC 의 공개 구간에서 앱 서버로 넘겨집니다.',
      explain: '고객 → 인터넷 → 인터넷 게이트웨이 → 로드 밸런서(공개 구간) → 앱 서버(비공개 구간)입니다.',
    },
    {
      id: 'predict-employee', stage: 'predict', type: 'pick',
      question: '직원이 관리 화면에 들어갈 때, 출발지와 목적지(앱 서버)를 빼고 지나는 장비를 모두 고르세요.',
      choices: ['isp', 'igw', 'lb', 'orouter', 'vgw', 'db'], answer: ['orouter', 'vgw'],
      hint: '직원은 인터넷이 아닌 전용 길을 씁니다.',
      explain: '직원 PC → 사무실 라우터 → 사설 연결 게이트웨이 → 앱 서버입니다. 인터넷과 공개 구간을 전혀 지나지 않습니다.',
    },
    { id: 'trace-customer', stage: 'trace', type: 'task', text: '[고객 → 공개 서비스]를 마지막 단계까지 따라가세요.', goal: { trace: 'customer-service', ok: true } },
    { id: 'trace-employee', stage: 'trace', type: 'task', text: '[직원 → 내부 관리 화면 (사설 연결)]을 따라가 고객 경로와 비교하세요.', goal: { trace: 'employee-admin', ok: true } },
    { id: 'trace-customer-db', stage: 'trace', type: 'task', text: '[고객 → DB 직접 접근]을 따라가 왜 닿을 수 없는지 확인하세요.', goal: { trace: 'customer-db', ok: false, blockedBy: 'db-private' } },
    { id: 'cut-private', stage: 'diagnose', type: 'task', text: '장애를 만듭니다. 사무실 라우터와 사설 연결 게이트웨이 사이 선(사설 연결)을 클릭해 끊으세요.', goal: { linkDown: 'orouter-vgw' } },
    {
      id: 'guess-private', stage: 'diagnose', type: 'pick', single: true,
      question: '직원만 "관리 화면이 안 열려요"라고 하고, 고객 서비스는 정상입니다. 먼저 확인할 장비를 고르세요.',
      choices: ['emp', 'orouter', 'isp', 'igw', 'lb', 'app'], answer: ['orouter'],
      hint: '고객 서비스가 된다면 앱 서버와 공개 구간은 정상입니다. 직원만 쓰는 길의 사무실 쪽 끝은?',
      explain: '직원만 쓰는 사설 연결을 먼저 봅니다. 사무실 라우터의 회선 표시등과 라우팅 표, 클라우드 콘솔의 연결 상태를 확인합니다.',
    },
    { id: 'trace-employee-fail', stage: 'diagnose', type: 'task', text: '사설 연결이 끊긴 상태에서 [직원 → 내부 관리 화면 (사설 연결)]을 따라가 어디서 멈추는지 확인하세요.', goal: { trace: 'employee-admin', ok: false, linkDown: 'orouter-vgw' } },
    { id: 'trace-customer-ok', stage: 'diagnose', type: 'task', text: '같은 상태에서 [고객 → 공개 서비스]는 정상인지 확인하세요.', goal: { trace: 'customer-service', ok: true, linkDown: 'orouter-vgw' } },
  ],
};

const COWORKING_SCENARIO = {
  id: 'coworking',
  ready: true,
  title: '공유 오피스 회사',
  summary: '건물 운영사가 네트워크 하나를 깔아 두고, 여러 입주사와 방문자가 함께 쓰는 공유 오피스의 예시입니다. 입주사마다 VLAN 을 나누고, 공용 Wi-Fi 와 공용 프린터는 따로 둡니다.',
  focus: '입주사가 공용 프린터와 인터넷은 쓰지만, 다른 입주사 PC 에는 닿지 못하는 이유를 봅니다.',
  finishText: '같은 건물, 같은 스위치를 써도 입주사마다 VLAN 이 다르고, VLAN 을 넘는 지점(코어 방화벽)에서 입주사끼리의 통신을 막는다는 것을 확인했습니다. 모두가 함께 쓰는 트렁크가 끊기면 건물 전체가 영향을 받는다는 것도 보았습니다.',
  viewBox: [0, 0, 1300, 760],
  zones: [
    { id: 'building', label: '공유 오피스 건물 네트워크 (운영사 관리)', x: 20, y: 20, width: 870, height: 720, tone: 'inside' },
    { id: 'tenant-a', label: '입주사 A (VLAN 110)', x: 40, y: 60, width: 270, height: 240, tone: 'office' },
    { id: 'tenant-b', label: '입주사 B (VLAN 120)', x: 40, y: 330, width: 270, height: 250, tone: 'server' },
    { id: 'common', label: '공용 구역 (VLAN 200)', x: 330, y: 480, width: 540, height: 250, tone: 'guest' },
    { id: 'internet', label: '인터넷', x: 910, y: 20, width: 370, height: 720, tone: 'outside' },
  ],
  devices: [
    {
      id: 'apc', name: 'A사 PC', type: 'pc', zone: 'tenant-a', x: 170, y: 165, address: '10.110.0.21',
      role: '입주사 A 직원의 PC 입니다.', impact: '이 직원 한 명만 영향을 받습니다.', terms: ['tenant'], labs: ['lab9-vlan-trunk'],
    },
    {
      id: 'bpc', name: 'B사 PC', type: 'pc', zone: 'tenant-b', x: 170, y: 440, address: '10.120.0.33',
      role: '입주사 B 직원의 PC 입니다. 같은 층 스위치에 꽂혀 있지만 VLAN 이 다릅니다.', impact: '이 직원 한 명만 영향을 받습니다.', terms: ['tenant', 'vlan'], labs: ['lab9-vlan-trunk'],
    },
    {
      id: 'fsw', name: '층 스위치', type: 'switch', zone: 'building', x: 450, y: 300, address: '',
      role: '층의 모든 자리와 AP 가 꽂히는 스위치입니다. 포트마다 입주사 VLAN 을 정하고, 코어 방화벽과는 트렁크로 잇습니다.',
      impact: '이 층의 입주사와 방문자 모두가 인터넷과 프린터를 못 씁니다.', terms: ['switch', 'vlan', 'trunk'], labs: ['lab9-vlan-trunk'],
    },
    {
      id: 'core', name: '코어 방화벽 (L3)', type: 'firewall', zone: 'building', x: 730, y: 300, address: '각 VLAN 게이트웨이 / 외부 203.0.113.90',
      role: 'VLAN 마다 게이트웨이 주소를 갖고 라우팅하면서, 입주사끼리의 통신은 막고 공용 프린터와 인터넷만 허용합니다. 인터넷으로 나갈 때 NAT 도 합니다.',
      impact: '건물 전체가 인터넷도 공용 프린터도 못 씁니다.', terms: ['firewall', 'l3switch', 'tenant', 'nat'], labs: ['lab9-vlan-trunk', 'lab10-static-routing'],
    },
    {
      id: 'visitor', name: '방문자 노트북', type: 'laptop', zone: 'common', x: 430, y: 610, address: '10.200.0.120',
      role: '라운지에서 공용 Wi-Fi 를 쓰는 방문자입니다.', impact: '이 방문자 한 명만 영향을 받습니다.', terms: ['wireless'], labs: [],
    },
    {
      id: 'ap', name: '공용 Wi-Fi AP', type: 'ap', zone: 'common', x: 600, y: 610, address: '',
      role: '라운지 공용 Wi-Fi 를 만들고, 여기에 붙은 기기를 VLAN 200 에 넣습니다.', impact: '공용 Wi-Fi 사용자만 끊깁니다.', terms: ['ap', 'wireless'], labs: [],
    },
    {
      id: 'printer', name: '공용 프린터', type: 'printer', zone: 'common', x: 790, y: 610, address: '10.200.0.50',
      role: '모든 입주사가 함께 쓰는 프린터입니다. 코어 방화벽에 직접 꽂혀 있습니다.', impact: '모든 입주사가 인쇄를 못 합니다.', terms: [], labs: [],
    },
    {
      id: 'isp', name: '인터넷', type: 'cloud', zone: 'internet', x: 1080, y: 300, address: '',
      role: '건물 밖 네트워크입니다.', impact: '건물 전체가 인터넷을 못 쓰지만 공용 프린터는 됩니다.', terms: ['isp'], labs: [],
    },
    {
      id: 'web', name: '외부 웹사이트', type: 'server', zone: 'internet', x: 1080, y: 110, address: 'www.example.com',
      role: '인터넷의 다른 회사 웹 서버입니다.', impact: '이 웹사이트만 열리지 않습니다.', terms: [], labs: ['lab8-dns'],
    },
  ],
  links: [
    { id: 'apc-fsw', a: 'apc', b: 'fsw', kind: 'wired', label: 'VLAN 110' },
    { id: 'bpc-fsw', a: 'bpc', b: 'fsw', kind: 'wired', label: 'VLAN 120' },
    { id: 'visitor-ap', a: 'visitor', b: 'ap', kind: 'wireless', label: 'Wi-Fi' },
    { id: 'ap-fsw', a: 'ap', b: 'fsw', kind: 'wired', label: 'VLAN 200' },
    { id: 'fsw-core', a: 'fsw', b: 'core', kind: 'trunk', label: '트렁크', downHint: '층 스위치와 코어 방화벽 사이 트렁크입니다. 양쪽 포트 표시등과 허용 VLAN 목록을 확인합니다.' },
    { id: 'core-printer', a: 'core', b: 'printer', kind: 'wired', label: 'VLAN 200' },
    { id: 'core-isp', a: 'core', b: 'isp', kind: 'wan', label: 'WAN', downHint: '건물 인터넷 회선입니다. 코어 방화벽 WAN 표시등과 통신사 회선을 확인합니다.' },
    { id: 'isp-web', a: 'isp', b: 'web', kind: 'wan', label: '' },
  ],
  policies: [
    {
      id: 'tenant-isolation', at: 'core', name: '입주사 간 차단', summary: '다른 입주사, 공용 Wi-Fi → 입주사 차단', fixed: true,
      fromZones: ['tenant-a', 'tenant-b', 'common'], toZones: ['tenant-a', 'tenant-b'],
      reason: '방화벽 규칙: 출발지와 목적지가 서로 다른 입주사이거나 공용 Wi-Fi 에서 입주사로 가는 연결이면 버립니다. 입주사는 공용 프린터와 인터넷만 쓸 수 있습니다.',
      hint: '의도한 차단입니다. 다른 회사나 방문자가 우리 회사 PC 에 접근하면 안 되기 때문입니다. 운영사가 관리하는 규칙이라 입주사가 끌 수 없습니다.',
    },
  ],
  flows: [
    {
      id: 'apc-printer', title: 'A사 PC → 공용 프린터', from: 'apc', to: 'printer',
      summary: 'A사 직원이 공용 프린터로 인쇄합니다.',
      hops: [
        { device: 'apc', request: '공용 프린터 10.200.0.50 은 다른 VLAN 이라 게이트웨이(코어 방화벽)에게 맡깁니다.', response: '인쇄 완료 응답을 받았습니다. 통신 성공입니다.' },
        { device: 'fsw', request: '"VLAN 110" 꼬리표를 붙여 트렁크로 코어 방화벽에 보냅니다.', response: '꼬리표를 떼고 A사 PC 포트로 보냅니다.' },
        { device: 'core', tag: 'VLAN 110 → 200 허용', request: '목적지가 공용 VLAN 200 의 프린터입니다. "입주사 → 공용 프린터"는 허용 규칙이 있어 프린터 쪽으로 라우팅합니다.', response: '응답을 VLAN 110 으로 라우팅해 돌려보냅니다.' },
        { device: 'printer', request: '인쇄 작업을 받아 출력합니다.', response: '작업 받음 응답을 보냅니다.' },
      ],
    },
    {
      id: 'apc-web', title: 'A사 PC → 인터넷', from: 'apc', to: 'web',
      summary: 'A사 직원이 회사 밖 웹사이트를 엽니다.',
      hops: [
        { device: 'apc', request: '목적지가 밖이므로 게이트웨이(코어 방화벽)에게 맡깁니다.', response: '웹 페이지가 열립니다. 통신 성공입니다.' },
        { device: 'fsw', request: '"VLAN 110" 꼬리표를 붙여 트렁크로 보냅니다.', response: '꼬리표를 떼고 A사 PC 포트로 보냅니다.' },
        { device: 'core', tag: 'NAT', request: '사설 IP 를 건물 공인 IP 203.0.113.90 으로 바꿔 인터넷으로 보냅니다.', response: 'NAT 표를 보고 A사 PC 로 되돌립니다.' },
        { device: 'isp', request: '웹 서버까지 전달합니다.', response: '건물 공인 IP 로 돌려보냅니다.' },
        { device: 'web', request: '요청을 받았습니다.', response: '웹 페이지를 보냅니다.' },
      ],
    },
    {
      id: 'bpc-apc', title: 'B사 PC → A사 PC', from: 'bpc', to: 'apc', expect: 'blocked',
      summary: 'B사 PC 에서 A사 PC 의 공유 폴더에 접속을 시도합니다.',
      hops: [
        { device: 'bpc', request: 'A사 PC 10.110.0.21 은 다른 VLAN 이라 게이트웨이(코어 방화벽)에게 맡깁니다.', response: '' },
        { device: 'fsw', request: '"VLAN 120" 꼬리표를 붙여 트렁크로 보냅니다. 같은 스위치에 꽂혀 있어도 VLAN 이 달라 A사 PC 로 바로 보내지 않습니다.', response: '' },
        { device: 'core', request: '', response: '' },
      ],
    },
    {
      id: 'visitor-apc', title: '방문자(공용 Wi-Fi) → A사 PC', from: 'visitor', to: 'apc', expect: 'blocked',
      summary: '라운지의 방문자가 A사 PC 에 접속을 시도합니다.',
      hops: [
        { device: 'visitor', request: 'A사 PC 주소로 접속을 시도합니다. 다른 VLAN 이라 게이트웨이에게 맡깁니다.', response: '' },
        { device: 'ap', request: 'VLAN 200 으로 표시해 층 스위치로 보냅니다.', response: '' },
        { device: 'fsw', request: '"VLAN 200" 꼬리표를 붙여 트렁크로 보냅니다.', response: '' },
        { device: 'core', request: '', response: '' },
      ],
    },
  ],
  checklist: [
    {
      id: 'predict-printer', stage: 'predict', type: 'pick',
      question: 'A사 PC 에서 공용 프린터로 인쇄할 때, 출발지와 목적지를 빼고 지나는 장비를 모두 고르세요.',
      choices: ['fsw', 'core', 'ap', 'isp', 'bpc'], answer: ['fsw', 'core'],
      hint: '프린터는 같은 건물이지만 다른 VLAN(200)에 있습니다. VLAN 을 넘으려면 라우팅이 필요합니다.',
      explain: 'A사 PC → 층 스위치 → 코어 방화벽 → 공용 프린터입니다. VLAN 이 달라서 같은 건물 안이어도 코어 방화벽을 거쳐 라우팅됩니다.',
    },
    {
      id: 'predict-block', stage: 'predict', type: 'pick', single: true,
      question: 'B사 PC 가 A사 PC 에 접속하려 하면 어디서 막힐까요?',
      choices: ['fsw', 'core', 'apc'], answer: ['core'],
      hint: '층 스위치는 VLAN 을 나누기만 합니다. VLAN 을 넘어가는 지점에 규칙이 있습니다.',
      explain: '층 스위치는 VLAN 이 다른 포트끼리 바로 보내지 않고 트렁크로 올려 보냅니다. VLAN 을 넘는 코어 방화벽에서 입주사 간 차단 규칙에 걸립니다.',
    },
    { id: 'trace-printer', stage: 'trace', type: 'task', text: '[A사 PC → 공용 프린터]를 마지막 단계까지 따라가세요.', goal: { trace: 'apc-printer', ok: true } },
    { id: 'trace-tenant', stage: 'trace', type: 'task', text: '[B사 PC → A사 PC]를 따라가 어디서, 어떤 규칙 때문에 막히는지 확인하세요.', goal: { trace: 'bpc-apc', ok: false, blockedBy: 'tenant-isolation' } },
    { id: 'trace-visitor', stage: 'trace', type: 'task', text: '[방문자(공용 Wi-Fi) → A사 PC]도 같은 곳에서 막히는지 확인하세요.', goal: { trace: 'visitor-apc', ok: false, blockedBy: 'tenant-isolation' } },
    { id: 'cut-trunk', stage: 'diagnose', type: 'task', text: '장애를 만듭니다. 층 스위치와 코어 방화벽 사이 선(트렁크)을 클릭해 끊으세요.', goal: { linkDown: 'fsw-core' } },
    {
      id: 'guess-trunk', stage: 'diagnose', type: 'pick', single: true, acceptAny: true,
      question: '입주사 A, B 와 방문자 모두 "인터넷도 프린터도 안 돼요"라고 합니다. 먼저 확인할 장비를 하나 고르세요.',
      choices: ['apc', 'bpc', 'fsw', 'core', 'printer', 'isp'], answer: ['fsw', 'core'],
      hint: '한 회사만이 아니라 건물 전체가 안 됩니다. 모두가 함께 지나는 구간은 어디인가요?',
      explain: '모두가 함께 쓰는 층 스위치와 코어 방화벽 사이(트렁크)를 먼저 봅니다. 한 입주사만의 문제라면 그 회사 PC 나 포트를 봤겠지만, 전체가 안 되면 공통 구간이 원인입니다.',
    },
    { id: 'trace-printer-fail', stage: 'diagnose', type: 'task', text: '트렁크가 끊긴 상태에서 [A사 PC → 공용 프린터]를 따라가 어디서 멈추는지 확인하세요.', goal: { trace: 'apc-printer', ok: false, linkDown: 'fsw-core' } },
  ],
};

const DIAGRAM_STAGES = [
  { id: 'predict', title: '먼저 예상하기' },
  { id: 'trace', title: '경로 확인하기' },
  { id: 'diagnose', title: '장애 진단하기' },
];

const DIAGRAM_SCENARIOS = [SMALL_OFFICE_SCENARIO, DEPARTMENTS_SCENARIO, BRANCH_SCENARIO, SHOP_SCENARIO, CLOUD_SCENARIO, COWORKING_SCENARIO];

/* ---------- 3. 계산 (경로, 영향 범위, 체크리스트) ---------- */

const DiagramEngine = (() => {
  function deviceOf(scenario, deviceId) {
    return scenario.devices.find(device => device.id === deviceId);
  }

  function linkOf(scenario, linkId) {
    return scenario.links.find(link => link.id === linkId);
  }

  function linkBetween(scenario, firstId, secondId) {
    return scenario.links.find(link => link.kind !== 'tunnel' && ((link.a === firstId && link.b === secondId) || (link.a === secondId && link.b === firstId)));
  }

  function neighborsOf(scenario, deviceId) {
    return scenario.links
      .filter(link => link.a === deviceId || link.b === deviceId)
      .map(link => ({ link, device: deviceOf(scenario, link.a === deviceId ? link.b : link.a) }));
  }

  function createState() {
    return { downLinks: new Set(), offDevices: new Set(), disabledRules: new Set() };
  }

  // 이 장비에 걸린 보안 규칙 중 이번 통신(출발 구역 → 목적 구역 또는 목적 장비)에 맞는 것을 찾음. 같은 구역끼리는 규칙 대상이 아님
  function blockingPolicy(scenario, flow, deviceId, state) {
    const fromZone = deviceOf(scenario, flow.from).zone;
    const toZone = deviceOf(scenario, flow.to).zone;
    if (fromZone === toZone) return null;
    return (scenario.policies ?? []).find(policy =>
      policy.at === deviceId && !state.disabledRules.has(policy.id) && policy.fromZones.includes(fromZone) &&
      ((policy.toZones ?? []).includes(toZone) || (policy.toDevices ?? []).includes(flow.to))) ?? null;
  }

  // 준비된 경로를 한 칸씩 걸으며 선, 장비, 보안 규칙, 터널 상태를 확인함. 요청이 끝까지 가면 같은 길을 거꾸로 응답이 돌아옴
  // 허용한 요청의 응답은 방화벽이 기억했다가 통과시키므로 응답 쪽은 규칙을 다시 보지 않음
  // shortcut: 경로는 시나리오에 적어 둔 hops 를 그대로 쓰고 라우팅 표로 찾지 않음, 우회 경로가 있는 회사 유형이 생기면 그래프 탐색으로 바꿈
  function traceFlow(scenario, flowId, state) {
    const flow = scenario.flows.find(candidate => candidate.id === flowId);
    const steps = [];
    const hops = flow.hops;
    for (let index = 0; index < hops.length; index += 1) {
      const hop = hops[index];
      const device = deviceOf(scenario, hop.device);
      const previous = index > 0 ? deviceOf(scenario, hops[index - 1].device) : null;
      const link = previous ? linkBetween(scenario, previous.id, device.id) : null;
      const incoming = link ? { id: link.id, from: previous.id, to: device.id } : null;
      if (link && state.downLinks.has(link.id)) {
        steps.push({
          phase: 'fail', deviceId: previous.id, link: incoming,
          title: `멈춤: ${previous.name}`,
          text: `${previous.name} ↔ ${device.name} 연결(${link.label || LINK_KIND_NAMES[link.kind]})이 끊겨 있어 요청이 더 나가지 못합니다.`,
          cause: link.downHint ?? '끊긴 선을 다시 연결하면 통신이 됩니다.',
        });
        return { flow, ok: false, steps, stop: { linkId: link.id, deviceId: previous.id } };
      }
      if (state.offDevices.has(device.id)) {
        steps.push({
          phase: 'fail', deviceId: device.id, link: incoming,
          title: `멈춤: ${device.name}`,
          text: index === 0 ? `출발 장비(${device.name}) 전원이 꺼져 있어 요청을 보내지 못합니다.` : `${device.name} 전원이 꺼져 있어 요청을 받지도, 넘기지도 못합니다.`,
          cause: '장비 전원과 상태 표시등을 확인하고, 켠 뒤 다시 시도합니다.',
        });
        return { flow, ok: false, steps, stop: { deviceId: device.id } };
      }
      const policy = index > 0 ? blockingPolicy(scenario, flow, device.id, state) : null;
      if (policy) {
        steps.push({
          phase: 'blocked', arrived: true, deviceId: device.id, link: incoming, policyId: policy.id,
          title: `차단: ${device.name}`, tag: `보안 규칙: ${policy.name}`, text: policy.reason, cause: policy.hint,
        });
        return { flow, ok: false, steps, stop: { deviceId: device.id, policyId: policy.id } };
      }
      if (hop.requires && state.downLinks.has(hop.requires)) {
        const required = linkOf(scenario, hop.requires);
        steps.push({
          phase: 'fail', arrived: true, deviceId: device.id, link: incoming,
          title: `멈춤: ${device.name}`,
          text: `${required.label} 연결이 끊겨 있어 이 장비가 패킷을 보낼 길이 없습니다. 패킷을 버립니다.`,
          cause: required.downHint ?? '끊긴 연결을 다시 맺으면 통신이 됩니다.',
        });
        return { flow, ok: false, steps, stop: { deviceId: device.id, linkId: required.id } };
      }
      steps.push({
        phase: 'request', deviceId: device.id, link: incoming, tag: hop.tag, tunnelId: hop.requires,
        title: index === 0 ? `출발: ${device.name}` : index === hops.length - 1 ? `도착: ${device.name}` : `통과: ${device.name}`,
        text: hop.request,
      });
    }
    for (let index = hops.length - 1; index >= 0; index -= 1) {
      const hop = hops[index];
      const device = deviceOf(scenario, hop.device);
      const sender = index < hops.length - 1 ? deviceOf(scenario, hops[index + 1].device) : null;
      steps.push({
        phase: 'response', deviceId: device.id, tag: hop.tag, tunnelId: hop.requires,
        link: sender ? { id: linkBetween(scenario, sender.id, device.id).id, from: sender.id, to: device.id } : null,
        title: index === hops.length - 1 ? `응답 보냄: ${device.name}` : index === 0 ? `응답 도착: ${device.name}` : `응답 통과: ${device.name}`,
        text: hop.response,
      });
    }
    return { flow, ok: true, steps, stop: null };
  }

  const LINK_KIND_NAMES = { wired: '랜선', wireless: '무선', wan: '인터넷 회선', trunk: '트렁크', tunnel: 'VPN 터널', private: '사설 연결' };

  function copyState(state) {
    return { downLinks: new Set(state.downLinks), offDevices: new Set(state.offDevices), disabledRules: new Set(state.disabledRules) };
  }

  // 장비 하나가 꺼지거나 선 하나가 끊기면, 지금 되는 통신 예제 중 무엇이 실패하게 되는지 계산함
  function affectedFlows(scenario, state, change) {
    const changed = copyState(state);
    if (change.linkId) changed.downLinks.add(change.linkId);
    if (change.deviceId) changed.offDevices.add(change.deviceId);
    return scenario.flows.filter(flow => traceFlow(scenario, flow.id, state).ok && !traceFlow(scenario, flow.id, changed).ok);
  }

  /* 체크리스트: 실습과 같이 지금 단계만 판정하고, 그 단계가 시작된 뒤 일어난 일만 인정함 */

  function createSession(scenario) {
    return { scenarioId: scenario.id, state: createState(), events: [], sequence: 0, itemIndex: 0, itemStartSequence: 0, pickAnswers: {} };
  }

  function recordEvent(session, event) {
    session.sequence += 1;
    session.events.push({ ...event, sequence: session.sequence });
  }

  // 목표(goal)는 데이터로 적음: { linkDown }, { deviceOff }, { ruleOff } 는 지금 상태, { trace, ok, 조건 } 은 그 단계 이후 끝까지 본 경로
  function goalMet(goal, session, startSequence) {
    const state = session.state;
    if (goal.trace) {
      return session.events.some(event => event.sequence > startSequence && event.type === 'trace-finished' &&
        event.flowId === goal.trace && event.ok === goal.ok &&
        (!goal.linkDown || event.downLinks.includes(goal.linkDown)) &&
        (!goal.deviceOff || event.offDevices.includes(goal.deviceOff)) &&
        (!goal.ruleOff || event.disabledRules.includes(goal.ruleOff)) &&
        (!goal.blockedBy || event.blockedBy === goal.blockedBy));
    }
    if (goal.linkDown) return state.downLinks.has(goal.linkDown);
    if (goal.deviceOff) return state.offDevices.has(goal.deviceOff);
    if (goal.ruleOff) return state.disabledRules.has(goal.ruleOff);
    return false;
  }

  function isItemDone(item, session, startSequence) {
    if (item.type === 'pick') {
      return session.events.some(event => event.sequence > startSequence && event.type === 'pick' && event.itemId === item.id && (event.correct || event.revealed));
    }
    return goalMet(item.goal, session, startSequence);
  }

  // 끝난 단계 수만큼 앞으로 감. 새로 끝난 항목 목록을 돌려줌
  function advanceChecklist(scenario, session) {
    const finished = [];
    while (session.itemIndex < scenario.checklist.length) {
      const item = scenario.checklist[session.itemIndex];
      if (!isItemDone(item, session, session.itemStartSequence)) break;
      finished.push(item);
      session.itemIndex += 1;
      session.itemStartSequence = session.sequence;
    }
    return finished;
  }

  function isPickCorrect(item, chosen) {
    if (item.acceptAny) return chosen.size === 1 && item.answer.includes([...chosen][0]);
    return chosen.size === item.answer.length && item.answer.every(id => chosen.has(id));
  }

  function answerPick(scenario, session, itemId, selectedIds, reveal = false) {
    const item = scenario.checklist.find(candidate => candidate.id === itemId);
    const correct = !reveal && isPickCorrect(item, new Set(selectedIds));
    session.pickAnswers[itemId] = { tries: (session.pickAnswers[itemId]?.tries ?? 0) + (reveal ? 0 : 1), correct, revealed: reveal };
    recordEvent(session, { type: 'pick', itemId, correct, revealed: reveal });
    return correct;
  }

  function toggleIn(set, key) {
    const had = set.has(key);
    if (had) set.delete(key);
    else set.add(key);
    return had;
  }

  function toggleLink(session, linkId) {
    const wasDown = toggleIn(session.state.downLinks, linkId);
    recordEvent(session, { type: wasDown ? 'link-up' : 'link-down', linkId });
  }

  function toggleDevice(session, deviceId) {
    const wasOff = toggleIn(session.state.offDevices, deviceId);
    recordEvent(session, { type: wasOff ? 'device-on' : 'device-off', deviceId });
  }

  function toggleRule(scenario, session, ruleId) {
    if (scenario.policies.find(policy => policy.id === ruleId)?.fixed) return;
    const wasOff = toggleIn(session.state.disabledRules, ruleId);
    recordEvent(session, { type: wasOff ? 'rule-on' : 'rule-off', ruleId });
  }

  function recordTraceFinished(session, trace) {
    recordEvent(session, {
      type: 'trace-finished', flowId: trace.flow.id, ok: trace.ok, blockedBy: trace.stop?.policyId ?? null,
      downLinks: [...session.state.downLinks], offDevices: [...session.state.offDevices], disabledRules: [...session.state.disabledRules],
    });
  }

  // 시나리오 데이터가 서로 맞는지와 대표 결과를 확인함. 앱 시작 때와 Node 점검에서 부름
  function runSelfChecks(scenarios) {
    const assert = (condition, message) => { if (!condition) throw new Error(`구성도 자체 점검 실패: ${message}`); };
    for (const scenario of scenarios.filter(candidate => candidate.ready)) {
      const where = scenario.id;
      const zoneIds = new Set(scenario.zones.map(zone => zone.id));
      const deviceIds = new Set(scenario.devices.map(device => device.id));
      const linkIds = new Set(scenario.links.map(link => link.id));
      const flowIds = new Set(scenario.flows.map(flow => flow.id));
      const policies = scenario.policies ?? [];
      for (const device of scenario.devices) assert(zoneIds.has(device.zone), `${where} 장비 ${device.id} 의 구역 ${device.zone} 이 없음`);
      for (const link of scenario.links) assert(deviceIds.has(link.a) && deviceIds.has(link.b), `${where} 선 ${link.id} 의 장비가 없음`);
      for (const policy of policies) {
        assert(deviceIds.has(policy.at), `${where} 규칙 ${policy.id} 의 장비가 없음`);
        assert([...policy.fromZones, ...(policy.toZones ?? [])].every(zoneId => zoneIds.has(zoneId)), `${where} 규칙 ${policy.id} 의 구역이 없음`);
      }
      for (const flow of scenario.flows) {
        assert(flow.hops[0].device === flow.from, `${where} ${flow.id} 출발 장비가 첫 단계와 다름`);
        flow.hops.forEach((hop, index) => {
          assert(deviceIds.has(hop.device), `${where} ${flow.id} 의 장비 ${hop.device} 가 없음`);
          if (index > 0) assert(linkBetween(scenario, flow.hops[index - 1].device, hop.device), `${where} ${flow.id} 의 ${index} 번째 구간에 선이 없음`);
          if (hop.requires) assert(linkIds.has(hop.requires), `${where} ${flow.id} 가 요구하는 연결 ${hop.requires} 가 없음`);
        });
        const trace = traceFlow(scenario, flow.id, createState());
        if (flow.expect === 'blocked') {
          assert(!trace.ok && trace.steps.at(-1).phase === 'blocked', `${where} ${flow.id} 는 정상 상태에서 차단되어야 함`);
          const policy = policies.find(candidate => candidate.id === trace.stop.policyId);
          // 끌 수 있는 규칙이면 끄고 나서 끝까지 가야 하므로 경로가 목적지까지 적혀 있어야 함
          if (!policy.fixed) {
            assert(flow.hops.at(-1).device === flow.to, `${where} ${flow.id} 는 끌 수 있는 규칙이라 목적지까지 적어야 함`);
            const relaxed = createState();
            relaxed.disabledRules.add(policy.id);
            assert(traceFlow(scenario, flow.id, relaxed).ok, `${where} ${flow.id} 규칙을 끄면 통과해야 함`);
          }
        } else {
          assert(flow.hops.at(-1).device === flow.to, `${where} ${flow.id} 마지막 단계가 목적지가 아님`);
          assert(trace.ok && trace.steps.length === flow.hops.length * 2, `${where} ${flow.id} 정상 상태 경로`);
        }
      }
      for (const item of scenario.checklist) {
        if (item.type === 'pick') {
          assert(item.choices.every(id => deviceIds.has(id)), `${where} ${item.id} 보기 장비가 없음`);
          assert(item.answer.every(id => item.choices.includes(id)), `${where} ${item.id} 정답이 보기에 없음`);
        } else {
          const goal = item.goal;
          assert(!goal.trace || flowIds.has(goal.trace), `${where} ${item.id} 경로 ${goal.trace} 가 없음`);
          assert(!goal.linkDown || linkIds.has(goal.linkDown), `${where} ${item.id} 선 ${goal.linkDown} 이 없음`);
          assert(!goal.deviceOff || deviceIds.has(goal.deviceOff), `${where} ${item.id} 장비 ${goal.deviceOff} 가 없음`);
          assert([goal.ruleOff, goal.blockedBy].filter(Boolean).every(id => policies.some(policy => policy.id === id)), `${where} ${item.id} 규칙이 없음`);
        }
      }
    }
    const office = scenarios.find(scenario => scenario.id === 'small-office');
    const wanDown = createState();
    wanDown.downLinks.add('router-isp');
    const failedWeb = traceFlow(office, 'pc1-web', wanDown);
    assert(!failedWeb.ok && failedWeb.stop.linkId === 'router-isp' && failedWeb.steps.at(-1).deviceId === 'router', 'WAN 이 끊기면 공유기에서 멈춤');
    assert(traceFlow(office, 'pc1-printer', wanDown).ok, 'WAN 이 끊겨도 인쇄는 됨');
    assert(affectedFlows(office, createState(), { deviceId: 'ap' }).map(flow => flow.id).join() === 'laptop-web,laptop-printer', 'AP 가 꺼지면 노트북 경로만 실패');
    assert(affectedFlows(office, createState(), { deviceId: 'sw' }).length === office.flows.length, '스위치가 꺼지면 모든 경로 실패');
    const branch = scenarios.find(scenario => scenario.id === 'branch');
    const tunnelDown = createState();
    tunnelDown.downLinks.add('vpn');
    assert(traceFlow(branch, 'branch-server', tunnelDown).stop.deviceId === 'bvpn', '터널이 끊기면 지사 VPN 라우터에서 멈춤');
    assert(traceFlow(branch, 'branch-web', tunnelDown).ok, '터널이 끊겨도 인터넷은 됨');
  }

  return {
    deviceOf, linkOf, linkBetween, neighborsOf, createState, traceFlow, affectedFlows,
    createSession, recordEvent, advanceChecklist, answerPick, toggleLink, toggleDevice, toggleRule, recordTraceFinished, runSelfChecks,
  };
})();
