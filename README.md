# 3D 네트워크 실습실

브라우저에서 가상 PC와 스위치, 라우터, 서버를 직접 연결하며 네트워크를 배우는 실습 앱입니다. 랜선을 꽂고 IP를 설정한 뒤 Ping, 터미널, 구성도, 패킷 캡처로 결과를 확인할 수 있습니다. 실습의 완료 여부는 가상 장비의 상태와 통신 결과에 따라 판정됩니다.

[실행 방법](#실행-방법) | [첫 실습](#첫-실습) | [단계별 실습 목록](#단계별-실습-목록) | [개발과 검증](#개발과-검증)

---

## 실행 방법

최신 Chrome 또는 Edge와 Python 3가 필요합니다. 3D 라이브러리와 웹폰트는 CDN에서 불러오므로 인터넷 연결이 필요합니다.

```bash
git clone https://github.com/lumiere-0/networkstudy_3D.git
cd networkstudy_3D
python -m http.server 8765
```

macOS나 Linux에서 `python` 명령이 없으면 `python3 -m http.server 8765`를 실행합니다. 브라우저에서 [http://localhost:8765](http://localhost:8765)를 열고, 서버를 종료할 때는 실행한 터미널에서 `Ctrl+C`를 누릅니다.

---

## 첫 실습

![랜선 연결하기 실습의 3D 작업대, 왼쪽 아래 메모 버튼, 오른쪽 실습 안내](docs/screenshot.jpg)

1. 홈에서 **랜선 연결 실습 시작**을 누릅니다.
2. 랜선 끝을 클릭해 집고 PC A의 `eth0`에 꽂습니다. 같은 랜선의 반대쪽 끝은 스위치의 빈 포트에 꽂습니다. 남은 랜선으로 PC B도 연결합니다. **장비 목록**의 **집기**와 **여기에 꽂기** 버튼으로도 같은 조작을 할 수 있습니다.
3. 스위치를 클릭해 확대하고 두 PC가 연결된 포트의 LED를 확인합니다.
4. **PC A 명령 프롬프트 열기**를 눌러 `ping 192.168.10.20`을 실행합니다. 첫 실습의 IP는 미리 설정되어 있습니다. PC B에서 응답이 오면 완료입니다.

막히면 **힌트**를 눌러 어디를 볼지, 어떻게 확인할지, 정답 순으로 확인할 수 있습니다. 완료 후에는 **다음 추천 실습**이나 **홈으로**를 선택할 수 있습니다.

---

## 화면과 조작

### 홈과 단계별 실습

홈에서는 첫 실습을 시작하거나 진행 중인 과제를 **이어서 하기**로 다시 엽니다. 실습 중에는 왼쪽 위 **3D 네트워크 실습실** 제목이나 **홈** 메뉴를 눌러 돌아갈 수 있습니다.

**단계별 실습**에서 소제목을 펼치면 각 실습의 난이도와 완료 상태가 보입니다. 실습 유형, 주제, CCNA 여부로 필터링할 수 있습니다. 홈의 **리눅스 명령어**와 **패킷 분석**은 해당 유형만 모아 보여 줍니다.

<br>

### 3D 작업대와 실습 메모

- **3D 작업대**에서 드래그로 시점을 돌리고 스크롤로 확대합니다. 장비를 클릭하면 포트와 상태를 가까이 볼 수 있고, **전체 보기**를 누르면 기본 시점으로 돌아갑니다.
- **실습 안내**는 과제와 장비 상태, 판정 체크리스트를 보여 줍니다. **장비 목록**에서 포트를 조작하거나 장비 창을 열 수 있습니다. 실습 안의 **구성도**에서는 지금 배선과 통신 흐름을 확인합니다.
- 넓은 화면에서는 작업대와 안내 사이의 손잡이를 좌우로 끌어 안내 너비를 조절합니다. 손잡이를 두 번 클릭하면 기본 너비로 돌아갑니다. 좁은 화면에서는 작업대와 안내가 위아래로 배치됩니다.
- 작업대 왼쪽 아래 **📝**로 실습 메모를 엽니다. 메모창 오른쪽 위의 **↗**를 대각선으로 끌어 폭과 높이를 함께 조절할 수 있습니다.

<br>

### 회사 구성도와 자유 실습실

**회사 구성도**에서는 소규모 사무실, 부서가 여러 개인 회사, 본사와 지사, 쇼핑몰, 클라우드, 공유 오피스의 네트워크를 살펴봅니다. 선택한 시나리오의 통신 흐름을 따라가며 체크리스트를 풉니다.

**자유 실습실**에서는 빈 작업대에 PC, 스위치, 라우터, 서버를 추가하고 연결해 Ping과 웹 접속을 테스트할 수 있습니다. 소규모 사무실 구성도에서는 작업대로 복제해서 바로 실험할 수 있습니다. 원하는 구성은 이름을 붙여 저장하고 나중에 불러올 수 있습니다.

홈, 단계별 실습, 회사 구성도에는 라이트와 다크 모드가 있습니다. 3D 실습은 고정된 밝은 화면을 사용합니다.

<br>

### 장비 창과 패킷 분석

| 도구 | 할 수 있는 일 |
|---|---|
| Windows 명령 프롬프트와 IP 설정 | 수동 IP 또는 DHCP 설정, `ipconfig`, `ping`, `tracert`, `nslookup` 실행 |
| Cisco IOS 스타일 콘솔 | 스위치 포트, VLAN, 라우팅, DHCP와 NAT 설정 및 확인 |
| 리눅스 터미널 | `ls`, `cat`, `grep`, `ip addr`, `ip route`, `ip route get`, `ping`, `curl`, `ss`, `systemctl` 연습 |
| 패킷 캡처 | 포트를 골라 캡처하고 `arp`, `icmp`, `dns`, `tcp.port == 80` 등의 필터로 패킷과 계층별 필드 확인 |

<br>

### 이어서 하기와 저장

최근 작업의 배선, 장비 설정, 판정 단계, 터미널 기록은 브라우저에 저장됩니다. 홈의 **이어서 하기**로 열 수 있으며, **이 실습 처음부터**를 누르면 실습 장비와 진행 상태가 초기 상태로 돌아갑니다.

완료와 복습 완료 기록, 실습별 메모, 자유 실습 저장본도 같은 브라우저에서 다시 볼 수 있습니다. 저장은 브라우저의 사이트별 저장소를 사용하므로, 같은 브라우저에서도 접속 주소나 포트를 바꾸면 저장 내용이 별도로 관리됩니다.

---

## 단계별 실습 목록

번호는 앱에 표시되는 추천 순서입니다. 제목을 누르면 로컬 서버가 실행 중일 때 해당 실습이 바로 열립니다. 실습 번호가 바뀌어도 진입 링크에는 기존 실습 ID를 사용합니다.

### 1단계 장비 연결하기

| 번호 | 실습 | 난이도 | 배울 내용 |
|---|---|---|---|
| 1 | [랜선 연결하기](http://localhost:8765/#lab/lab1-cabling) | 기초 | 포트 찾기, 배선, 링크 LED와 Ping 확인 |

<br>

### 2단계 사무실 PC 연결하기

| 번호 | 실습 | 난이도 | 배울 내용 |
|---|---|---|---|
| 2 | [IP 설정하고 통신 확인하기](http://localhost:8765/#lab/lab2-ip-ping) | 기초 | 같은 네트워크에 IP를 설정하고 Ping으로 확인 |
| 3 | [라우터와 기본 게이트웨이](http://localhost:8765/#lab/lab5-router-gateway) | 기초 | 다른 네트워크로 가는 기본 게이트웨이 설정 |
| 4 | [서브넷 나누기](http://localhost:8765/#lab/lab6-subnetting) | 기초 | /24를 /25로 나누고 통신 범위 확인 |
| 5 | [DHCP로 IP 자동 할당](http://localhost:8765/#lab/lab7-dhcp) | 기초 | 주소, 마스크, 게이트웨이 자동 할당 |
| 6 | [DNS로 이름 찾기](http://localhost:8765/#lab/lab8-dns) | 기초 | IP 접속과 이름 접속을 비교해 DNS 설정 복구 |
| 7 | [IP 주소만 알 때 MAC 주소 찾기 (ARP)](http://localhost:8765/#lab/lab15-arp) | 입문 | ARP 요청, 응답과 주소 테이블 확인 |
| 8 | [리눅스에서 목적지별 다음 홉 찾기](http://localhost:8765/#lab/lab24-linux-next-hop) | 입문 | `ip route get`으로 직접 연결과 기본 경로 구별 |
| 9 | [공용 프린터의 IP를 DHCP로 예약하기](http://localhost:8765/#lab/lab26-printer-reservation) | 중급 | MAC 기반 예약, 테스트 인쇄, 재시작 뒤 주소 확인 |

<br>

### 3단계 회사 네트워크 구성하기

| 번호 | 실습 | 난이도 | 배울 내용 |
|---|---|---|---|
| 10 | [스위치와 MAC 주소](http://localhost:8765/#lab/lab4-mac-table) | 기초 | 스위치의 MAC 주소 학습 확인 |
| 11 | [VLAN과 트렁크](http://localhost:8765/#lab/lab9-vlan-trunk) | 기초 | 부서별 VLAN 분리와 스위치 사이 트렁크 연결 |
| 12 | [정적 라우팅](http://localhost:8765/#lab/lab10-static-routing) | 기초 | 요청과 응답이 오갈 경로 설정 |
| 13 | [겹치는 경로 중 어느 쪽으로 갈까 (최장 일치)](http://localhost:8765/#lab/lab18-longest-prefix) | 중급 | 접두사가 가장 긴 경로 선택 |
| 14 | [고리 모양 연결인데 왜 멀쩡할까요 (STP)](http://localhost:8765/#lab/lab16-stp) | 중급 | 루트 브리지와 차단된 포트 확인 |
| 15 | [랜선 두 개를 하나처럼 쓰기 (EtherChannel, LACP)](http://localhost:8765/#lab/lab17-lacp) | 중급 | 물리 링크 묶기와 한 회선 단절 시 통신 확인 |
| 16 | [새 AP에 불이 안 들어와요 (PoE 전력 예산)](http://localhost:8765/#lab/lab14-poe) | 입문 | `show power inline`으로 전력 예산 확인 |
| 17 | [사무실 PC가 인터넷에 못 나가요 (NAT/PAT)](http://localhost:8765/#lab/free-demo-nat) | 중급 | PAT 설정 전후의 외부 통신 비교 |

<br>

### 4단계 장애 진단하기

| 번호 | 실습 | 난이도 | 배울 내용 |
|---|---|---|---|
| 18 | [연결이 안 되는 이유 찾기](http://localhost:8765/#lab/lab3-troubleshooting) | 기초 | LED, IP 설정, Ping 순서로 점검 |
| 19 | [같은 스위치인데 한 PC만 외부에 못 나가요](http://localhost:8765/#lab/lab21-gateway-comparison) | 기초 | 정상 PC와 비교해 게이트웨이 복구 |
| 20 | [서로 다른 마스크로 응답이 돌아오지 않아요](http://localhost:8765/#lab/lab22-asymmetric-masks) | 입문 | 요청과 응답이 서로 다른 마스크를 적용하는 경우 확인 |
| 21 | [랜선이 꽂혀도 스위치 포트가 꺼져 있어요](http://localhost:8765/#lab/lab23-disabled-port) | 입문 | 관리자가 비활성화한 포트를 찾아 복구 |
| 22 | [구성도와 실제 연결이 달라요 (CDP, LLDP)](http://localhost:8765/#lab/lab12-cdp-lldp) | 입문 | 인접 장비 출력으로 문서에 적힌 포트 확인 |
| 23 | [링크는 켜져 있는데 느려요 (속도, 듀플렉스)](http://localhost:8765/#lab/lab13-speed-duplex) | 입문 | 속도, 듀플렉스, 오류 카운터 비교 |
| 24 | [회의실 Wi-Fi만 자꾸 끊겨요 (2.4GHz 채널)](http://localhost:8765/#lab/lab19-wireless-channel) | 중급 | 겹치지 않는 무선 채널 선택 |
| 25 | [로그 순서가 이상해요 (NTP, Syslog)](http://localhost:8765/#lab/lab20-ntp-syslog) | 중급 | 시계를 맞추고 로그 순서 확인 |
| 26 | [처음 Ping을 보내면 왜 ARP가 먼저 보일까요?](http://localhost:8765/#lab/pcap-arp) | 입문 | 캡처에서 ARP 요청과 응답 찾기 |
| 27 | [Ping은 되는데 웹페이지가 안 열려요 (패킷 분석)](http://localhost:8765/#lab/pcap-web) | 중급 | ICMP 응답과 TCP SYN, RST 비교 |
| 28 | [터미널에서 파일 찾기](http://localhost:8765/#lab/linux-files) | 기초 | `pwd`, `ls`, `cd`, `cat`, `grep`으로 업무 메모 찾기 |
| 29 | [리눅스 PC의 네트워크 상태 확인하기](http://localhost:8765/#lab/linux-net) | 기초 | IP 주소, 경로와 링크 상태 확인 |
| 30 | [Ping은 되는데 웹페이지가 안 열려요 (리눅스)](http://localhost:8765/#lab/linux-web) | 입문 | `curl`과 `ss`로 웹 서비스 장애 복구 |
| 31 | [DNS 이름 없음과 무응답 구별하기](http://localhost:8765/#lab/lab25-dns-evidence) | 입문 | NXDOMAIN 응답과 응답 없는 질의를 구별 |
| 32 | [Ping은 되는데 웹페이지가 안 열려요 (시연)](http://localhost:8765/#lab/free-demo-web) | 기초 | 웹 서비스 상태에 따른 접속 결과 비교 |
| 33 | [종합 장애 해결](http://localhost:8765/#lab/lab11-troubleshooting) | 기초 | 두 가지 업무 신고를 진단하고 복구 |

<br>

### CCNA 범위와 복습

**단계별 실습**에서 **CCNA 실습만**을 선택하면 관련 실습을 모아 볼 수 있습니다. 각 실습 안내 맨 아래의 **CCNA 200-301 시험 범위 연결**을 펼치면 시험 항목 번호가 표시됩니다. [시험 범위 대응표](CCNA_MAP.md)의 예전 실습 번호는 화면의 추천 순서와 다를 수 있으므로 제목을 기준으로 찾으세요.

**복습 (새 장애)** 버튼은 7번, 13~16번, 22~30번 실습에 있습니다. 복습 완료 기록은 일반 완료 기록과 함께 표시됩니다.

---

## 개발과 검증

HTML과 JavaScript로 구성되어 있어 별도 빌드 단계가 없습니다. 3D 화면은 [three.js](https://threejs.org/)로 그리며, 화면 글꼴은 Pretendard, 명령 입력은 JetBrains Mono를 사용합니다.

### 자동 점검

[Node.js](https://nodejs.org/)가 설치되어 있으면 저장소 루트에서 다음 명령을 실행할 수 있습니다. 각 스크립트가 `ALL OK`로 끝나면 통과입니다.

```bash
node checks/walkthrough.js .
node checks/walkthrough_ccna.js .
node checks/freelab_test.js .
node checks/nat_test.js .
node checks/capture_test.js .
node checks/linux_test.js .
node checks/practice_test.js .
```

<br>

### 주요 파일

| 파일 | 역할 |
|---|---|
| `index.html`, `app.js` | 화면, 3D 작업대, 장비 조작, 진행 및 메모 저장 |
| `curriculum.js` | 앱에서 표시하는 네 단계와 실습 추천 순서 |
| `labs.js`, `labs-ccna.js`, `labs-practice.js` | 실습 상황, 단계, 판정, 힌트 |
| `engine.js` | 링크, IP, VLAN, 라우팅, DHCP, DNS, NAT와 가상 콘솔 명령 |
| `freelab.js`, `capture.js`, `linux.js` | 자유 실습실, 패킷 캡처, 리눅스 명령 시뮬레이션 |
| `diagrams.js`, `diagram-view.js` | 회사 구성도와 시나리오 화면 |
| `checks/` | Node.js 자동 점검 |
| [CHECKLIST.md](CHECKLIST.md) | 구현 차수별 기능과 검증 기록 |

---

## 현재 범위와 로드맵

- 회사 구성도는 시나리오에 정의된 경로를 따라가며, 구성도 체크리스트는 새로고침하면 초기화됩니다.
- 자유 실습실의 구성도 복제는 소규모 사무실을 지원합니다. 무선 AP와 노트북은 자유 실습실에서 추가할 수 없습니다.
- 패킷 캡처는 `tracert`의 TTL별 패킷과 TCP FIN을 표시하지 않습니다. 리눅스의 `grep`은 문자열 검색을 지원하고, 파이프 뒤에 사용할 수 있는 명령은 `grep`입니다.
- VM 브리지와 NAT 비교, 컨테이너 포트 확인, Python 가상 환경, 예비 경로 전환, MTU, 동적 NAT 풀은 향후 실습 주제입니다.
- 실행은 로컬 서버 기준입니다.
