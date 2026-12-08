// 리눅스 터미널 실습실(9차)을 엔진만으로 점검하는 스크립트임: 셸 명령 출력, 장비별 상태 분리, 세 실습의 안내 모드와 복습 모드
// 사용: node linux_test.js <netlab3d 폴더> [verbose]
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const folder = process.argv[2];
const verbose = process.argv[3] === 'verbose';
const failures = [];
const context = vm.createContext({ console, Date, Math, TextEncoder });
for (const file of ['labs.js', 'labs-ccna.js', 'engine.js', 'freelab.js', 'capture.js', 'linux.js']) vm.runInContext(fs.readFileSync(path.join(folder, file), 'utf8'), context, { filename: file });
vm.runInContext('this.LAB_DEFINITIONS = LAB_DEFINITIONS; this.NetEngine = NetEngine; this.FreeLab = FreeLab; this.LinuxLab = LinuxLab; this.reviewLabOf = reviewLabOf;', context);
const { LAB_DEFINITIONS, NetEngine: E, FreeLab: F, LinuxLab: L, reviewLabOf } = context;

const expect = (condition, label) => { if (!condition) failures.push(label); };
const run = (world, deviceId, text) => {
  const result = L.runCommand(world, deviceId, text);
  E.refreshNetworkState(world);
  if (verbose) console.log(`${L.prompt(world, deviceId)}${text}\n${result.lines.join('\n')}`);
  return result.lines.join('\n');
};

// 1. 셸 기본 명령과 장비별 상태
{
  const world = F.createStartWorld('linux-office');
  expect(L.prompt(world, 'pc1') === 'student@pc1:~$ ', `prompt: ${L.prompt(world, 'pc1')}`);
  expect(run(world, 'pc1', 'pwd') === '/home/student', 'pwd home');
  expect(run(world, 'pc1', 'ls') === 'downloads/  lab/  notes.txt', `ls: ${run(world, 'pc1', 'ls')}`);
  expect(run(world, 'pc1', 'ls -a').includes('.bashrc'), 'ls -a shows hidden');
  expect(run(world, 'pc1', 'ls -la').includes('drwxr-xr-x'), 'ls -la long');
  expect(run(world, 'pc1', 'ls -z').includes('invalid option'), 'ls bad option');
  run(world, 'pc1', 'cd lab');
  run(world, 'pc1', 'cd memo');
  expect(L.prompt(world, 'pc1') === 'student@pc1:~/lab/memo$ ', 'prompt after cd');
  run(world, 'pc1', 'cd ..');
  expect(world.linux.pc1.cwd === '/home/student/lab', 'cd ..');
  expect(run(world, 'pc1', 'cd -') === '/home/student/lab/memo', 'cd - prints path');
  expect(run(world, 'pc1', 'cd nowhere').includes('No such file'), 'cd missing');
  expect(run(world, 'pc1', 'cd work-memo.txt').includes('Not a directory'), 'cd file');
  expect(run(world, 'pc1', 'cat work-memo.txt').split('\n').length === 6, 'cat six lines');
  expect(run(world, 'pc1', 'cat .').includes('Is a directory'), 'cat dir');
  expect(run(world, 'pc1', 'grep "웹 서버" work-memo.txt') === '2. 외부 웹 서버 주소: 198.51.100.20\n3. 웹 서버 담당자: 김서버 (내선 2040)', 'grep quoted');
  expect(run(world, 'pc1', 'grep -n 198 work-memo.txt') === '3:2. 외부 웹 서버 주소: 198.51.100.20', 'grep -n');
  expect(run(world, 'pc1', 'cat work-memo.txt | grep 공유기') === '5. 사무실 공유기 주소: 192.168.0.1', 'pipe grep');
  expect(run(world, 'pc1', 'ls | cat').includes('grep 만'), 'pipe only grep');
  expect(run(world, 'pc1', 'grep "열림 work-memo.txt').includes('따옴표'), 'unclosed quote');
  expect(run(world, 'pc1', 'ipconfig').includes('ip addr'), 'windows hint');
  expect(run(world, 'pc1', 'show ip int brief').includes('Cisco IOS'), 'ios hint');
  // 장비마다 현재 폴더가 따로임
  expect(run(world, 'pc2', 'pwd') === '/home/student' && world.linux.pc1.cwd !== world.linux.pc2.cwd, 'per device cwd');
  expect(run(world, 'web', 'whoami') === 'admin' && run(world, 'web', 'cat README.txt').includes('nginx'), 'server shell');
  expect(L.isLinux(world, 'pc1') && !L.isLinux(world, 'r1'), 'linux flag');
}

// 2. 네트워크 명령이 장비 상태를 따라감
{
  const world = F.createStartWorld('linux-office');
  const addr = run(world, 'pc1', 'ip addr');
  expect(addr.includes('inet 192.168.0.11/24 brd 192.168.0.255 scope global eth0') && addr.includes('state UP'), `ip addr: ${addr}`);
  expect(run(world, 'pc1', 'ip -4 a').includes('inet 192.168.0.11/24'), 'ip -4 a');
  const route = run(world, 'pc1', 'ip r');
  expect(route.startsWith('default via 192.168.0.1 dev eth0') && route.includes('192.168.0.0/24 dev eth0'), `ip route: ${route}`);
  const ping = run(world, 'pc1', 'ping -c 3 198.51.100.20');
  expect(ping.includes('3 packets transmitted, 3 received, 0% packet loss') && /ttl=6[0-3]/.test(ping), `ping: ${ping}`);
  expect(run(world, 'pc1', 'ping 192.168.0.12').includes('4 packets transmitted'), 'ping default 4');
  expect(run(world, 'pc1', 'ping -c 0 192.168.0.12').includes('1 부터 20'), 'ping bad count');
  // 구성도에서 주소를 바꾸면 터미널도 바뀜
  E.createSetupApi(world).setIp('pc1', '192.168.0.77', '255.255.255.0', { gateway: '192.168.0.1' });
  expect(run(world, 'pc1', 'ip addr').includes('inet 192.168.0.77/24'), 'ip follows change');
  const found = E.findCableAt(world, 'pc1', 'eth0');
  E.unplugCable(world, found.cable.id, found.endIndex);
  E.refreshNetworkState(world);
  expect(run(world, 'pc1', 'ip addr').includes('NO-CARRIER') && run(world, 'pc1', 'ip route').includes('linkdown'), 'link down shown');
  expect(run(world, 'pc1', 'ping -c 3 198.51.100.20').includes('Network is unreachable'), 'ping no link');
}

// 3. curl, ss, systemctl
{
  const world = F.createStartWorld('linux-office:web');
  expect(run(world, 'pc1', 'curl http://198.51.100.20').includes('Connection refused'), 'curl refused');
  const closed = run(world, 'web', 'ss -tln');
  expect(closed.includes('0.0.0.0:22') && !closed.includes(':80 '), `ss closed: ${closed}`);
  expect(run(world, 'web', 'systemctl start nginx').includes('Interactive authentication'), 'systemctl needs sudo');
  expect(run(world, 'web', 'systemctl status nginx').includes('inactive (dead)'), 'status inactive');
  run(world, 'web', 'sudo systemctl start nginx');
  expect(run(world, 'web', 'ss -ltn').includes('0.0.0.0:80'), 'ss open');
  expect(run(world, 'web', 'sudo ss -ltnp').includes('nginx'), 'ss -p with sudo');
  expect(run(world, 'pc1', 'curl http://198.51.100.20').includes('<html>'), 'curl ok');
  expect(run(world, 'pc1', 'curl -I http://198.51.100.20').startsWith('HTTP/1.1 200 OK'), 'curl -I');
  expect(run(world, 'pc1', 'curl https://198.51.100.20').includes('http://'), 'curl https unsupported');
  expect(run(world, 'pc1', 'systemctl status nginx').includes('could not be found'), 'no nginx on pc');
}

// 4. 실습 진행 (화면 버튼과 같은 함수)
function runLab(lab, script) {
  const holder = { world: F.createStartWorld(lab.start) };
  const progress = E.createProgress(holder.world);
  const api = {
    get world() { return holder.world; },
    step: () => lab.steps[progress.stepIndex]?.id ?? 'done',
    at(id, label) { expect(api.step() === id, `${lab.id} ${label}: expected ${id}, at ${api.step()}`); },
    commit() { E.refreshNetworkState(holder.world); E.advanceProgress(lab, holder.world, progress); },
    sh(deviceId, text) { const out = run(holder.world, deviceId, text); api.commit(); return out; },
    act(action) { action(holder.world); api.commit(); },
    quiz(optionText) {
      const step = lab.steps[progress.stepIndex];
      const options = E.quizOptions(step, holder.world, progress.enteredSequence);
      expect(options.includes(optionText), `${lab.id} ${step.id}: option ${optionText} in ${options}`);
      expect(new Set(options).size === options.length, `${lab.id} ${step.id}: options unique ${options}`);
      E.answerQuiz(holder.world, step, progress.enteredSequence, optionText);
      api.commit();
    },
  };
  script(api);
  expect(progress.stepIndex === lab.steps.length, `${lab.id} finished (${progress.stepIndex}/${lab.steps.length}, at ${api.step()})`);
  for (const key of Object.keys(lab.report ?? {})) {
    const value = lab.report[key];
    expect(String(typeof value === 'function' ? value(E.createCheckContext(holder.world, 0)) : value).length > 0, `${lab.id} report ${key}`);
  }
}
const labOf = id => LAB_DEFINITIONS.find(lab => lab.id === id);

runLab(labOf('linux-files'), lab => {
  lab.at('pwd', 'start');
  lab.sh('pc2', 'pwd');
  lab.at('pwd', 'pwd on other device does not count');
  lab.sh('pc1', 'pwd');
  lab.sh('pc1', 'ls ~');
  lab.at('cd', 'after ls');
  lab.sh('pc1', 'cd /home/student/lab');
  lab.at('cd', 'half way');
  lab.sh('pc1', 'cd memo');
  lab.at('cat', 'after absolute and relative cd');
  lab.sh('pc1', 'cat ../readme.txt');
  lab.at('cat', 'other file does not count');
  lab.sh('pc1', 'cat ~/lab/memo/work-memo.txt');
  lab.sh('pc1', 'grep 담당자 work-memo.txt');
  lab.at('grep', 'wrong line does not count');
  lab.sh('pc1', 'cat work-memo.txt | grep -i 외부');
  lab.at('answer', 'equivalent pipe grep');
  lab.quiz('192.168.0.1');
  lab.at('answer', 'wrong answer');
  lab.quiz('198.51.100.20');
});
runLab(reviewLabOf(labOf('linux-files')), lab => {
  expect(lab.world.devices.pc1.hostName === 'DEV01' && L.prompt(lab.world, 'pc1') === 'intern@dev01:~$ ', 'files review prompt');
  lab.sh('pc1', 'cd work/2025/team');
  lab.at('r-find', 'last year folder');
  lab.sh('pc1', 'cd ../../2026/team');
  lab.sh('pc1', 'grep DNS ../../2025/team/team-memo.txt');
  lab.at('r-grep', 'old memo grep');
  lab.sh('pc1', 'grep -n DNS team-memo.txt');
  lab.quiz('192.168.0.53');
});

runLab(labOf('linux-net'), lab => {
  lab.sh('pc1', 'ip a');
  lab.quiz('192.168.0.11/24');
  lab.sh('pc1', 'ip r');
  lab.quiz('192.168.0.1');
  lab.sh('pc1', 'ping -c 3 192.168.0.12');
  lab.at('ping', 'ping other target');
  lab.sh('pc1', 'ping -c3 198.51.100.20');
  lab.at('unplug', 'after ping');
  const found = E.findCableAt(lab.world, 'pc1', 'eth0');
  lab.act(world => E.unplugCable(world, found.cable.id, found.endIndex));
  lab.sh('pc1', 'ping -c 3 198.51.100.20');
  lab.at('unplug', 'ping alone does not count');
  lab.sh('pc1', 'ip addr');
  lab.at('replug', 'after unplug ip addr');
  lab.act(world => E.plugCable(world, found.cable.id, found.endIndex, 'pc1', 'eth0'));
  lab.sh('pc1', 'ping -c 3 198.51.100.20');
});
runLab(reviewLabOf(labOf('linux-net')), lab => {
  expect(run(lab.world, 'pc1', 'ip addr').includes('inet 10.20.30.45/25 brd 10.20.30.127'), 'net review address');
  lab.quiz('10.20.30.45/25');
  lab.quiz('10.20.30.126');
  lab.sh('pc1', 'ping -c 3 198.51.100.80');
});

runLab(labOf('linux-web'), lab => {
  lab.sh('pc1', 'ping -c 3 198.51.100.20');
  lab.sh('pc1', 'curl http://198.51.100.20');
  lab.at('ss-closed', 'after curl');
  lab.sh('pc1', 'ss -ltn');
  lab.at('ss-closed', 'ss on client does not count');
  lab.sh('web', 'ss --tcp --listening --numeric');
  lab.at('start', 'long option ss');
  lab.act(world => F.setWebService(world, 'web', true));
  lab.sh('web', 'ss -tln');
  lab.sh('pc1', 'curl -s http://198.51.100.20');
});
runLab(reviewLabOf(labOf('linux-web')), lab => {
  expect(lab.world.devices.web.hostName === 'SHOP-WEB', 'web review host');
  lab.sh('pc1', 'curl http://198.51.100.80');
  lab.at('r-symptom', 'curl alone');
  lab.sh('pc1', 'ping -c 2 198.51.100.80');
  lab.sh('web', 'ss -ltn');
  lab.sh('web', 'sudo systemctl restart nginx');
  lab.sh('pc1', 'curl http://198.51.100.80');
});

if (failures.length) {
  console.log(`LINUX FAIL ${failures.length}\n${failures.join('\n')}`);
  process.exitCode = 1;
} else console.log('LINUX ALL OK');
