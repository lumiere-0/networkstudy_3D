'use strict';

const COURSE_STAGES = [
  { id: 'connect', title: '장비 연결하기', goal: '포트와 LED를 읽고 랜선을 연결해 첫 통신을 확인합니다.', order: [1, 'office-patch-panel'] },
  { id: 'office', title: '사무실 PC 연결하기', goal: 'IP 주소, 서브넷, 기본 게이트웨이와 DHCP를 다룹니다.', order: [2, 5, 6, 7, 8, 15, 24, 26, 'office-dhcp-full'] },
  { id: 'network', title: '회사 네트워크 구성하기', goal: '스위치와 라우터를 묶고 VLAN 및 경로 선택을 확인합니다.', order: [4, 9, 10, 18, 16, 17, 14, 'free-demo-nat', 'office-vlan-gateway'] },
  { id: 'diagnose', title: '장애 진단하기', goal: '구성도, 콘솔, 패킷의 증거로 장애를 좁히고 복구합니다.', order: [3, 21, 22, 23, 12, 13, 19, 20, 'packet', 'linux', 25, 'free-demo-web', 11, 'office-backup-route', 'office-path-mtu', 'office-local-web'] },
];

function courseGroups(labs) {
  return COURSE_STAGES.map(stage => ({
    ...stage,
    labs: stage.order.flatMap(key => labs.filter(lab =>
      typeof key === 'number' ? lab.number === key
        : key === 'packet' || key === 'linux' ? !lab.number && lab[key] && !lab.id.startsWith('office-')
          : lab.id === key)),
  }));
}
