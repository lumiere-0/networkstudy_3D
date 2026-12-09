'use strict';

// Guided practices share the existing progress system. A practice can use a fixed
// topology or register an office-world variant for capture and Linux controls.
const PRACTICE_MASK = '255.255.255.0';
const PRACTICE_GATEWAY = '192.168.0.1';
const PRACTICE_WEB = '198.51.100.20';
const PRACTICE_PRINTER = '192.168.0.120';
const PRACTICE_DNS_NAME = 'old.netlab.local';

const practiceEvent = (ctx, type, match) => ctx.eventsSinceStep(type)
  .some(event => Object.entries(match).every(([key, value]) => event[key] === value));
const practicePing = (ctx, deviceId, target, success) => practiceEvent(ctx, 'ping', { deviceId, target, success });

function practiceStep(id, instruction, check, hints, answer, explanation) {
  return { id, instruction, check, hints, answer, explanation };
}

function officePractice(name, setup) {
  const start = `practice-${name}`;
  FreeLab.registerStart(start, () => {
    const world = FreeLab.officeWorld();
    setup(world, NetEngine.createSetupApi(world));
    NetEngine.refreshNetworkState(world);
    world.events = [];
    return world;
  });
  return { free: true, start };
}

function classroomSetup(api) {
  for (const [index, letter] of ['A', 'B'].entries()) {
    const cable = `cable${index + 1}`;
    api.plug(cable, 0, `pc${letter}`, 'eth0');
    api.plug(cable, 1, 'sw1', `Fa0/${index + 1}`);
  }
}

const practiceLabs = [
  {
    ...officePractice('gateway', (world, api) => {
      api.setIp('pc2', '192.168.0.12', PRACTICE_MASK, { gateway: '192.168.0.99' });
    }),
    id: 'lab21-gateway-comparison', number: 21, topic: 'IP 주소와 서브넷', level: '기초',
    title: '같은 스위치인데 한 PC만 외부에 못 나가요',
    learning: '정상 PC를 기준으로 로컬 통신과 게이트웨이 설정을 비교합니다.',
    situation: '직원 PC 2에서만 외부 업무 서버에 접속할 수 없다고 합니다.',
    goal: '두 PC의 외부 Ping 결과와 IP 설정을 비교한 뒤 직원 PC 2의 외부 통신을 복구합니다.',
    steps: [
      practiceStep('compare-pcs', '직원 PC 1과 2에서 각각 <code>ipconfig</code>와 외부 서버 <code>ping 198.51.100.20</code>을 실행하세요. PC 2에서 PC 1(<code>192.168.0.11</code>)에도 ping을 보내세요.',
        ctx => ['pc1', 'pc2'].every(deviceId => practiceEvent(ctx, 'ipconfig', { deviceId }))
          && practicePing(ctx, 'pc1', PRACTICE_WEB, true) && practicePing(ctx, 'pc2', PRACTICE_WEB, false)
          && practicePing(ctx, 'pc2', '192.168.0.11', true),
        ['장비 목록에서 두 직원 PC의 명령 프롬프트를 여세요.', '정상 PC의 기본 게이트웨이 줄을 기준으로 PC 2의 값을 비교하세요.'],
        'PC 1은 외부 Ping에 성공하고 PC 2는 외부만 실패합니다. 게이트웨이 끝자리는 각각 .1과 .99입니다.',
        'PC 2에서 같은 네트워크의 PC 1로는 바로 보낼 수 있습니다. 외부 서버로 갈 때만 라우터가 필요합니다.'),
      practiceStep('repair-gateway', '직원 PC 2의 기본 게이트웨이를 고치고 외부 서버에 다시 ping을 보내세요.',
        ctx => ctx.ipOf('pc2').gateway === PRACTICE_GATEWAY && ctx.hasIp('pc2', '192.168.0.12', PRACTICE_MASK)
          && practicePing(ctx, 'pc2', PRACTICE_WEB, true),
        ['직원 PC 2의 IP 설정 화면을 여세요.', '기존 IP와 마스크를 유지하고, 게이트웨이만 PC 1에서 확인한 값으로 바꾼 뒤 다시 테스트하세요.'],
        '기본 게이트웨이를 192.168.0.1로 적용하고 PC 2에서 ping 198.51.100.20을 실행합니다.',
        '두 PC가 같은 라우터를 다음 홉으로 사용하면 둘 다 외부 서버에 도달합니다.'),
    ],
    summary: '정상 단말을 비교 기준으로 삼고 로컬과 외부를 따로 테스트하면, 케이블 장애와 게이트웨이 오설정을 구별할 수 있습니다.',
  },
  {
    id: 'lab22-asymmetric-masks', number: 22, topic: 'IP 주소와 서브넷', level: '입문',
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      classroomSetup(api);
      api.setIp('pcA', '192.168.10.10', PRACTICE_MASK);
      api.setIp('pcB', '192.168.10.130', '255.255.255.128');
    },
    title: '서로 다른 마스크로 응답이 돌아오지 않아요',
    learning: '요청과 응답이 각각 출발 장비의 마스크를 적용하는 이유를 확인합니다.',
    situation: '같은 스위치에 꽂힌 두 PC가 이전 작업 이후 서로 응답하지 않는다고 합니다.',
    goal: '양방향 Ping이 다르게 실패하는 이유를 찾고, 기존 주소를 유지하며 사무실 표준 /24로 통일합니다.',
    steps: [
      practiceStep('compare-masks', '두 PC에서 각각 <code>ipconfig</code>를 실행한 다음, PC A에서 <code>ping 192.168.10.130</code>, PC B에서 <code>ping 192.168.10.10</code>을 실행하세요.',
        ctx => ['pcA', 'pcB'].every(deviceId => practiceEvent(ctx, 'ipconfig', { deviceId }))
          && practiceEvent(ctx, 'ping', { deviceId: 'pcA', target: '192.168.10.130', reason: 'reply-blocked' })
          && practiceEvent(ctx, 'ping', { deviceId: 'pcB', target: '192.168.10.10', reason: 'no-route' }),
        ['장비 목록의 두 PC 명령 프롬프트에서 확인하세요.', 'ipconfig의 서브넷 마스크 줄과 두 Ping의 오류 메시지를 비교하세요.'],
        'PC A의 /24에서는 PC B가 같은 망입니다. PC B의 /25에서는 PC A가 다른 망이고 게이트웨이가 없습니다.',
        'A의 요청은 B에 닿아도 B가 A로 답할 경로가 없습니다. B에서 시작하면 요청부터 떠나지 못합니다.'),
      practiceStep('restore-mask', '사무실 표준인 <code>/24</code>로 맞추고 양쪽에서 다시 ping을 보내세요. 두 IP는 유지하세요.',
        ctx => ctx.hasIp('pcA', '192.168.10.10', PRACTICE_MASK) && ctx.hasIp('pcB', '192.168.10.130', PRACTICE_MASK)
          && practicePing(ctx, 'pcA', '192.168.10.130', true) && practicePing(ctx, 'pcB', '192.168.10.10', true),
        ['PC B의 IP 설정 화면입니다.', '마스크에 /24를 입력하고 적용한 뒤 두 명령 프롬프트에서 다시 Ping을 실행하세요.'],
        'PC B의 마스크를 255.255.255.0으로 바꾸고 양쪽 Ping의 응답을 확인합니다.',
        '양쪽 모두 상대를 같은 네트워크로 판단해 라우터 없이 응답을 주고받습니다.'),
    ],
    summary: '스위치의 링크가 살아 있어도 각 PC가 서로 다른 네트워크 경계를 적용하면 응답이 실패할 수 있습니다.',
  },
  {
    id: 'lab23-disabled-port', number: 23, topic: '스위치와 링크', level: '입문',
    topology: CLASSROOM_TOPOLOGY,
    setup(api) {
      classroomSetup(api);
      api.setIp('pcA', '192.168.10.10', PRACTICE_MASK);
      api.setIp('pcB', '192.168.10.20', PRACTICE_MASK);
      api.setSwitchPort('sw1', 'Fa0/2', { shutdown: true });
    },
    title: '랜선이 꽂혀도 스위치 포트가 꺼져 있어요',
    learning: '케이블 연결과 관리자가 비활성화한 인터페이스를 구별합니다.',
    situation: '자리 이동 뒤 PC B의 랜선은 꽂혀 있는데 포트 불이 들어오지 않는다고 합니다.',
    goal: '스위치의 관리 상태를 확인하고 원래 포트를 다시 켜 통신을 복구합니다.',
    steps: [
      practiceStep('inspect-disable', '스위치 콘솔에서 <code>show interfaces status</code>를 보고 PC B에서 PC A(<code>192.168.10.10</code>)에 ping을 보내세요.',
        ctx => ctx.portShutdown('sw1', 'Fa0/2') && ctx.cliSinceStep(['sw1'], ['show interfaces status'])
          && practicePing(ctx, 'pcB', '192.168.10.10', false),
        ['스위치 SW1의 콘솔과 PC B의 명령 프롬프트를 확인하세요.', 'Fa0/2의 상태를 읽어 빈 포트의 notconnect와 비교하세요.'],
        'Fa0/2에 랜선이 꽂혀 있지만 상태는 disabled입니다.',
        'disabled는 관리자가 포트를 끈 상태입니다. 케이블을 다시 꽂아도 포트 설정은 그대로입니다.'),
      practiceStep('enable-port', 'PC B의 원래 포트 Fa0/2를 켜고 PC B에서 다시 ping을 보내세요.',
        ctx => ctx.switchPortOf('pcB') === 'Fa0/2' && !ctx.portShutdown('sw1', 'Fa0/2') && practicePing(ctx, 'pcB', '192.168.10.10', true),
        ['SW1 콘솔의 Fa0/2 인터페이스 설정 모드에서 바꿉니다.', 'enable → configure terminal → interface Fa0/2 → no shutdown 순서로 실행하세요.'],
        'Fa0/2에서 no shutdown을 실행한 뒤 PC B에서 ping 192.168.10.10을 실행합니다.',
        '포트가 다시 활성화되면 같은 케이블과 IP를 유지한 채 링크와 통신이 함께 복구됩니다.'),
    ],
    summary: '포트 상태가 disabled이면 케이블과 IP를 바꾸기 전에 스위치 설정을 확인합니다.',
  },
  {
    ...officePractice('route-get', world => LinuxLab.setupShell(world, 'pc1')),
    id: 'lab24-linux-next-hop', number: 24, topic: '라우팅', level: '입문', linux: true,
    title: '리눅스에서 목적지별 다음 홉 찾기',
    learning: 'ip route의 연결 경로와 기본 경로를 목적지별 조회로 검증합니다.',
    situation: '동료가 사무실 프린터와 외부 웹 서버에 접속할 때 모두 게이트웨이를 거치는지 물었습니다.',
    goal: '리눅스 직원 PC 1에서 두 목적지에 적용되는 실제 경로를 조회하고 차이를 설명합니다.',
    steps: [
      practiceStep('linux-lookup', '직원 PC 1에서 <code>ip route</code>를 읽고 <code>ip route get 192.168.0.50</code>과 <code>ip route get 198.51.100.20</code>을 실행하세요.',
        ctx => practiceEvent(ctx, 'linux', { deviceId: 'pc1', command: 'ip-route' })
          && practiceEvent(ctx, 'linux', { deviceId: 'pc1', command: 'ip-route-get', target: '192.168.0.50', gateway: null })
          && practiceEvent(ctx, 'linux', { deviceId: 'pc1', command: 'ip-route-get', target: PRACTICE_WEB, gateway: PRACTICE_GATEWAY }),
        ['장비 목록에서 직원 PC 1의 리눅스 터미널을 여세요.', '두 ip route get 결과에서 via가 붙는지 확인하세요.'],
        '프린터는 dev eth0으로 직접 보냅니다. 외부 서버는 via 192.168.0.1입니다.',
        '프린터는 192.168.0.0/24에 있으므로 직접 연결 경로를 사용합니다. 외부 주소는 그 범위 밖입니다.'),
      {
        id: 'linux-interpret',
        instruction: '두 출력의 차이를 가장 잘 설명하는 문장을 고르세요.',
        quiz: { question: '기본 게이트웨이로 가는 목적지를 고르세요.', options: ['외부 웹 서버만', '프린터만', '둘 다'], answer: '외부 웹 서버만' },
        hints: ['리눅스 터미널에서 두 <code>ip route get</code> 출력의 다음 홉을 비교하세요.', 'via가 있으면 그 주소에 먼저 전달한다는 뜻입니다.'],
        answer: '외부 웹 서버만',
        explanation: '게이트웨이는 직접 연결 네트워크 밖에 있는 목적지로 보낼 때 사용합니다.',
      },
    ],
    summary: 'ip route는 후보를 나열하고 ip route get은 주어진 목적지에 사용할 인터페이스와 다음 홉을 보여 줍니다.',
  },
  {
    ...officePractice('dns', world => {
      world.devices.pc2.services = { dns: { serverName: 'dns.netlab.local', records: { 'portal.netlab.local': '198.51.100.20' } } };
    }),
    id: 'lab25-dns-evidence', number: 25, topic: 'DNS와 패킷', level: '입문', packet: true,
    capturePoint: { deviceId: 'pc1', portName: 'eth0' },
    title: 'DNS 이름 없음과 무응답 구별하기',
    learning: 'NXDOMAIN 응답 코드와 응답이 없는 질의를 패킷에서 구별합니다.',
    situation: '직원이 같은 이름의 DNS 조회인데 한 곳에서는 이름이 없고 다른 곳에서는 시간 초과라고 합니다.',
    goal: '직원 PC 1의 한 캡처에서 두 서버를 비교하고 각각의 근거가 되는 DNS 필드를 선택합니다.',
    steps: [
      practiceStep('dns-evidence', '직원 PC 1 eth0에서 캡처를 시작하세요. 직원 PC 1에서 <code>nslookup old.netlab.local 192.168.0.12</code>와 <code>nslookup old.netlab.local 192.168.0.50</code>을 실행하고 캡처를 멈추세요. 이름 없음 응답의 <b>응답 코드</b>와 무응답 질의의 <b>목적지 주소</b> 필드를 누르세요.',
        ctx => {
          const capture = ctx.capture();
          if (!capture?.id || capture.running || capture.point?.deviceId !== 'pc1') return false;
          const packets = capture.packets.filter(packet => packet.dns?.name === PRACTICE_DNS_NAME);
          const selected = (packet, fieldId) => practiceEvent(ctx, 'capture-field', { captureId: capture.id, number: packet.number, fieldId });
          return practiceEvent(ctx, 'nslookup', { deviceId: 'pc1', name: PRACTICE_DNS_NAME, serverAddress: '192.168.0.50', result: 'timeout' })
            && packets.some(packet => packet.ip.source === '192.168.0.12' && packet.dns.rcode === 3 && selected(packet, 'dns.flags.rcode'))
            && packets.some(packet => packet.ip.destination === '192.168.0.50' && !packet.dns.response && selected(packet, 'ip.dst'))
            && !packets.some(packet => packet.ip.source === '192.168.0.50' && packet.dns.response);
        },
        ['캡처 창의 직원 PC 1 eth0 및 직원 PC 1 명령 프롬프트를 사용하세요.', '표시 필터에 dns를 넣고, DNS 계층의 응답 코드와 IPv4 계층의 목적지 IP를 각각 선택하세요.'],
        '.12에서 돌아온 NXDOMAIN (3) 응답과 .50으로 보낸 질의의 IPv4 목적지 주소를 선택하세요. .50의 DNS 응답은 없습니다.',
        'NXDOMAIN은 DNS 서버가 보낸 명시적인 답입니다. 두 번째 목적지는 질의를 받지만 DNS 서비스가 없어 응답을 만들지 않습니다.'),
    ],
    summary: 'NXDOMAIN은 이름이 없다는 응답입니다. 시간 초과는 응답을 받지 못했다는 뜻이므로 질의가 어느 서버로 갔는지부터 확인합니다.',
  },
  {
    ...officePractice('printer', (world, api) => {
      world.devices.printer.services.print = true;
      api.addDhcpPool('r1', { name: 'OFFICE', network: '192.168.0.0', mask: PRACTICE_MASK, defaultRouter: PRACTICE_GATEWAY });
      api.setDhcp('printer');
    }),
    id: 'lab26-printer-reservation', number: 26, topic: 'DHCP', level: '중급',
    title: '공용 프린터의 IP를 DHCP로 예약하기',
    learning: 'MAC 기반 예약을 적용하고 두 PC에서 테스트 인쇄와 재시작을 검증합니다.',
    situation: '프린터 주소가 바뀌는 날마다 직원들이 인쇄 대상을 다시 설정해야 한다고 합니다.',
    goal: '프린터 주소를 192.168.0.120으로 예약하고 두 PC의 인쇄 및 재시작 후 주소 유지를 검증합니다.',
    steps: [
      practiceStep('reserve-printer', '프린터 명령 프롬프트에서 <code>ipconfig /all</code>로 MAC 주소를 확인하세요. R1에서 OFFICE 풀에 이 MAC을 <code>192.168.0.120</code>으로 예약한 뒤 프린터에서 <code>ipconfig /renew</code>를 실행하세요.',
        ctx => practiceEvent(ctx, 'ipconfig', { deviceId: 'printer', option: 'all' })
          && ctx.dhcpReservation('r1', 'OFFICE', 'printer') === PRACTICE_PRINTER
          && ctx.ipOf('printer').mode === 'dhcp' && ctx.ipOf('printer').address === PRACTICE_PRINTER
          && practiceEvent(ctx, 'dhcp', { deviceId: 'printer', address: PRACTICE_PRINTER, success: true }),
        ['장비 목록의 프린터 명령 프롬프트와 인터넷 공유기 R1 콘솔을 사용하세요.', 'R1에서 enable → configure terminal → ip dhcp pool OFFICE → <code>reservation &lt;프린터 MAC&gt; 192.168.0.120</code>을 실행합니다. reservation은 이 앱의 실습용 명령입니다.'],
        ctx => `R1의 OFFICE 풀에서 reservation ${ctx.macOf('printer')} 192.168.0.120을 입력한 다음 프린터에서 ipconfig /renew를 실행합니다.`,
        'DHCP 서버가 프린터의 MAC을 보고 동일한 주소를 할당합니다. 프린터는 자동 설정을 계속 사용합니다.'),
      practiceStep('print-from-both', '각 직원 PC의 명령 프롬프트에서 <code>test-print 192.168.0.120</code>을 실행하세요.',
        ctx => ['pc1', 'pc2'].every(deviceId => practiceEvent(ctx, 'test-print', { deviceId, target: PRACTICE_PRINTER, printerId: 'printer', success: true })),
        ['직원 PC 1과 직원 PC 2의 명령 프롬프트를 각각 여세요.', '두 PC에 같은 test-print 명령을 입력하고 프린터가 테스트 페이지를 받았는지 확인하세요.'],
        '두 PC에서 각각 test-print 192.168.0.120을 실행합니다.',
        '두 직원 PC의 테스트 요청이 예약 주소에 있는 같은 가상 프린터에 도달했습니다.'),
      practiceStep('restart-printer', '프린터를 재시작하고 직원 PC 한 대에서 같은 주소로 테스트 인쇄를 한 번 더 보내세요.',
        ctx => ctx.ipOf('printer').mode === 'dhcp' && ctx.ipOf('printer').address === PRACTICE_PRINTER
          && ctx.dhcpReservation('r1', 'OFFICE', 'printer') === PRACTICE_PRINTER
          && ctx.eventsSinceStep('printer-restart').some(event => event.deviceId === 'printer' && event.previousAddress === PRACTICE_PRINTER && event.address === PRACTICE_PRINTER
            && ctx.eventsSinceStep('test-print').some(job => job.sequence > event.sequence && ['pc1', 'pc2'].includes(job.deviceId) && job.printerId === 'printer' && job.target === PRACTICE_PRINTER && job.success)),
        ['장비 목록의 프린터 카드에서 재시작 버튼을 찾으세요.', '프린터 재시작 뒤 표시된 주소를 읽고, 직원 PC에서 test-print 192.168.0.120을 다시 실행하세요.'],
        '프린터 재시작 → 주소 192.168.0.120 확인 → 직원 PC 한 대에서 테스트 인쇄',
        '재시작으로 임대 주소를 새로 요청해도 예약이 같은 IP를 반환합니다.'),
    ],
    summary: 'DHCP 예약은 장비에는 자동 설정을 유지하면서 서버가 같은 장비에 정해진 주소를 임대하게 합니다.',
  },
];

LAB_DEFINITIONS.push(...practiceLabs.map(lab => ({ group: '추가 실습', terms: [], ...lab })));

function workbookDetails(lab) {
  if (lab.topic) return { topic: lab.topic, level: lab.level };
  const topicByNumber = ['스위치와 링크', 'IP 주소와 서브넷', '스위치와 링크', '스위치와 링크',
    '라우팅', 'IP 주소와 서브넷', 'DHCP', 'DNS와 패킷', '스위치와 링크', '라우팅',
    '종합 실습', '스위치와 링크', '스위치와 링크', '스위치와 링크', 'DNS와 패킷',
    '스위치와 링크', '스위치와 링크', '라우팅', '무선과 운영', '무선과 운영'];
  if (lab.number) return { topic: topicByNumber[lab.number - 1], level: lab.number <= 11 ? '기초' : lab.number <= 15 ? '입문' : '중급' };
  if (lab.packet) return { topic: 'DNS와 패킷', level: lab.id.includes('arp') ? '입문' : '중급' };
  if (lab.linux) return { topic: '리눅스', level: lab.id.includes('web') ? '입문' : '기초' };
  return { topic: '자유 실습과 시연', level: !lab.steps.length ? '자유' : lab.id === 'free-demo-nat' ? '중급' : '기초' };
}
