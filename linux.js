'use strict';
// 리눅스 터미널 실습실 모델임. 실제 컴퓨터에서 명령을 실행하지 않고, world 안의 장비 상태만 읽고 바꾸는 셸 시뮬레이터임.
// DOM 을 쓰지 않으므로 Node 에서도 그대로 불러 점검할 수 있음. engine.js, freelab.js 다음에 불러옴.
// 장비마다 world.linux[장비 id] 에 사용자, 홈 폴더, 현재 폴더, 파일을 따로 가짐. IP 와 링크, 웹 서비스는 world.devices 를 그대로 씀.

const LinuxLab = (() => {
  const { recordEvent, parseIpv4, formatIpv4, normalizeMask, deviceHasLink, traceConnection, sendEchoes, resolveName, lookupRoute } = NetEngine;

  /* ---------- 1. 장비별 셸 상태와 파일 ---------- */

  const isLinux = (world, deviceId) => world.devices[deviceId]?.os === 'linux';

  const parentOf = path => (path === '/' ? null : path.slice(0, path.lastIndexOf('/')) || '/');
  const baseNameOf = path => path.slice(path.lastIndexOf('/') + 1) || '/';

  // files 는 { 경로: 문자열(파일) 또는 null(폴더) }. 부모 폴더는 자동으로 만듦
  function createShell({ user = 'student', files = {} } = {}) {
    const home = `/home/${user}`;
    const shell = { user, home, cwd: home, previousCwd: null, files: {} };
    const addDirectory = path => {
      for (let current = path; current && !shell.files[current]; current = parentOf(current)) shell.files[current] = { type: 'dir' };
    };
    for (const path of ['/', '/etc', '/tmp', '/usr/bin', home]) addDirectory(path);
    for (const [path, content] of Object.entries(files)) {
      if (content === null) addDirectory(path);
      else {
        addDirectory(parentOf(path));
        shell.files[path] = { type: 'file', content };
      }
    }
    return shell;
  }

  function shellOf(world, deviceId) {
    world.linux ??= {};
    world.linux[deviceId] ??= createShell();
    return world.linux[deviceId];
  }

  function setupShell(world, deviceId, options) {
    world.linux ??= {};
    world.linux[deviceId] = createShell(options);
    world.devices[deviceId].os = 'linux';
  }

  function resolvePath(shell, text) {
    let raw = text === undefined || text === '' ? shell.home : text;
    if (raw === '~' || raw.startsWith('~/')) raw = shell.home + raw.slice(1);
    const parts = raw.startsWith('/') ? [] : shell.cwd.split('/').filter(Boolean);
    for (const part of raw.split('/')) {
      if (!part || part === '.') continue;
      if (part === '..') parts.pop();
      else parts.push(part);
    }
    return `/${parts.join('/')}`;
  }

  const displayPath = (shell, path) => (path === shell.home ? '~' : path.startsWith(`${shell.home}/`) ? `~${path.slice(shell.home.length)}` : path);
  const childrenOf = (shell, directory) => Object.keys(shell.files).filter(path => path !== '/' && parentOf(path) === directory).sort((a, b) => baseNameOf(a).localeCompare(baseNameOf(b)));

  function prompt(world, deviceId) {
    const shell = shellOf(world, deviceId);
    return `${shell.user}@${world.devices[deviceId].hostName.toLowerCase()}:${displayPath(shell, shell.cwd)}$ `;
  }

  /* ---------- 2. 입력 나누기 (따옴표, 파이프) ---------- */

  // 따옴표 안의 공백과 | 는 글자로 둠. shortcut: 변수($PWD), 와일드카드(*), 리다이렉션(>)은 해석하지 않음. 실습에 필요해지면 추가
  function splitPipeline(text) {
    const segments = [[]];
    let word = '';
    let hasWord = false;
    let quote = null;
    const endWord = () => {
      if (hasWord) segments[segments.length - 1].push(word);
      word = '';
      hasWord = false;
    };
    for (const character of text) {
      if (quote) {
        if (character === quote) quote = null;
        else word += character;
      } else if (character === '"' || character === "'") {
        quote = character;
        hasWord = true;
      } else if (/\s/.test(character)) {
        endWord();
      } else if (character === '|') {
        endWord();
        segments.push([]);
      } else {
        word += character;
        hasWord = true;
      }
    }
    if (quote) return { error: '따옴표가 닫히지 않았습니다. 여는 따옴표와 닫는 따옴표를 짝으로 적으세요.' };
    endWord();
    if (segments.length > 1 && segments.some(segment => !segment.length)) return { error: 'bash: syntax error near unexpected token `|\'' };
    return { segments };
  }

  /* ---------- 3. 명령 ---------- */

  const HELP_LINES = [
    '지원하는 명령 (리눅스 셸 시뮬레이터입니다. 내 컴퓨터에서 실행되지 않습니다)',
    '  pwd                         지금 위치(현재 폴더) 보기',
    '  ls [-l] [-a] [경로]         폴더 안 목록 보기 (이 시뮬레이터는 폴더 이름 끝에 / 를 붙임)',
    '  cd [경로]                   위치 옮기기. cd .. 한 칸 위, cd 또는 cd ~ 홈 폴더, cd - 이전 위치',
    '  cat 파일                    파일 내용 보기',
    '  grep [-i] [-n] [-v] 패턴 파일   패턴이 들어 있는 줄만 보기. 명령 | grep 패턴 도 됨',
    '                              -i 대소문자 무시, -n 줄 번호, -v 패턴이 없는 줄',
    '  whoami, hostname            사용자 이름, 장비 이름 보기',
    '  clear                       화면 지우기',
    '  ip addr (ip a, ip -4 addr)  랜카드(인터페이스)와 IPv4 주소 보기',
    '  ip route (ip r)             경로 표와 기본 게이트웨이(default via) 보기',
    '  ip route get <IPv4>         목적지에 적용되는 경로 확인',
    '  ping -c 횟수 주소           ICMP Echo 를 횟수만큼 보내기 (1 부터 20)',
    '  curl [-I] http://주소       웹 페이지 받기. -I 는 응답 헤더만',
    '  ss -ltn [-p]                연결을 기다리는(LISTEN) TCP 포트 보기. 옵션 순서는 자유 (ss -tln)',
    '  sudo systemctl status|start|stop|restart nginx   웹 서비스 상태 보기, 켜기, 끄기 (웹 서버에서)',
    '경로: / 로 시작하면 절대 경로, 아니면 지금 위치 기준. ~ 는 홈 폴더, .. 는 한 칸 위.',
    '키: 위, 아래 화살표로 이전 명령을 다시 불러옵니다. 문자열에 공백이 있으면 "웹 서버" 처럼 따옴표로 묶습니다.',
  ];

  const FOREIGN_HINTS = {
    ipconfig: 'Windows 명령 프롬프트의 명령입니다. 리눅스에서는 ip addr 로 주소를 봅니다.',
    ifconfig: '예전 리눅스 명령이라 이 장비에는 설치되어 있지 않습니다. ip addr 를 쓰세요.',
    dir: 'Windows 명령입니다. 리눅스에서는 ls 를 씁니다.',
    cls: 'Windows 명령입니다. 리눅스에서는 clear 를 씁니다.',
    type: 'Windows 명령입니다. 리눅스에서는 cat 으로 파일을 봅니다.',
    findstr: 'Windows 명령입니다. 리눅스에서는 grep 을 씁니다.',
    netstat: '이 장비에는 netstat 이 없습니다. ss -ltn 을 쓰세요.',
    tracert: 'Windows 명령입니다. 이 시뮬레이터는 traceroute 를 아직 지원하지 않습니다.',
    traceroute: '이 시뮬레이터는 traceroute 를 아직 지원하지 않습니다.',
    show: 'Cisco IOS 명령입니다. 라우터나 스위치의 콘솔(Cisco IOS CLI)에서 입력합니다.',
    enable: 'Cisco IOS 명령입니다. 라우터나 스위치의 콘솔(Cisco IOS CLI)에서 입력합니다.',
    configure: 'Cisco IOS 명령입니다. 라우터나 스위치의 콘솔(Cisco IOS CLI)에서 입력합니다.',
    conf: 'Cisco IOS 명령입니다. 라우터나 스위치의 콘솔(Cisco IOS CLI)에서 입력합니다.',
  };

  const record = (world, deviceId, shell, command, detail) => recordEvent(world, 'linux', { deviceId, command, cwd: shell.cwd, ...detail });
  const output = (lines, extra = {}) => ({ lines, errors: [], ...extra });
  const failure = (errors, extra = {}) => ({ lines: [], errors, ...extra });

  // -la 처럼 붙여 쓴 옵션을 글자 하나씩 나눔. 허용하지 않은 글자가 있으면 그 글자를 돌려줌
  function parseFlags(words, allowed) {
    const flags = new Set();
    const rest = [];
    for (const word of words) {
      if (/^-[A-Za-z0-9]+$/.test(word)) {
        for (const letter of word.slice(1)) {
          if (!allowed.includes(letter)) return { invalid: letter };
          flags.add(letter);
        }
      } else rest.push(word);
    }
    return { flags, rest };
  }

  const byteLength = text => new TextEncoder().encode(text).length;

  function longListLine(shell, path) {
    const entry = shell.files[path];
    const isDirectory = entry.type === 'dir';
    const size = isDirectory ? 4096 : byteLength(entry.content);
    const owner = path.startsWith(shell.home) ? shell.user : 'root';
    return `${isDirectory ? 'drwxr-xr-x' : '-rw-r--r--'} ${isDirectory ? 2 : 1} ${owner.padEnd(7)} ${owner.padEnd(7)} ${String(size).padStart(5)} Dec  8 09:00 ${baseNameOf(path)}${isDirectory ? '/' : ''}`;
  }

  function commandLs(world, deviceId, shell, words) {
    const parsed = parseFlags(words, ['l', 'a']);
    if (parsed.invalid) return failure([`ls: invalid option -- '${parsed.invalid}'`, '이 시뮬레이터의 ls 는 -l, -a 옵션만 지원합니다. (help 참고)']);
    const targets = parsed.rest.length ? parsed.rest : [''];
    const lines = [];
    const errors = [];
    for (const target of targets) {
      const path = resolvePath(shell, target === '' ? shell.cwd : target);
      const entry = shell.files[path];
      if (!entry) {
        errors.push(`ls: cannot access '${target}': No such file or directory`);
        continue;
      }
      let entries = entry.type === 'dir' ? childrenOf(shell, path) : [path];
      if (!parsed.flags.has('a')) entries = entries.filter(child => !baseNameOf(child).startsWith('.'));
      if (targets.length > 1 && entry.type === 'dir') lines.push(`${target}:`);
      if (parsed.flags.has('l')) {
        if (entry.type === 'dir') lines.push(`total ${entries.length * 4}`);
        lines.push(...entries.map(child => longListLine(shell, child)));
      } else if (entries.length) {
        lines.push(entries.map(child => `${baseNameOf(child)}${shell.files[child].type === 'dir' ? '/' : ''}`).join('  '));
      }
      record(world, deviceId, shell, 'ls', { path, entries: entries.map(baseNameOf), long: parsed.flags.has('l') });
    }
    return { lines, errors };
  }

  function commandCd(world, deviceId, shell, words) {
    if (words.length > 1) return failure(['bash: cd: too many arguments']);
    let target = words[0];
    if (target === '-') {
      if (!shell.previousCwd) return failure(['bash: cd: OLDPWD not set']);
      target = shell.previousCwd;
    }
    const path = resolvePath(shell, target);
    const entry = shell.files[path];
    if (!entry) return failure([`bash: cd: ${words[0]}: No such file or directory`]);
    if (entry.type !== 'dir') return failure([`bash: cd: ${words[0]}: Not a directory`]);
    shell.previousCwd = shell.cwd;
    shell.cwd = path;
    record(world, deviceId, shell, 'cd', { path });
    return output(words[0] === '-' ? [path] : []);
  }

  function commandCat(world, deviceId, shell, words) {
    if (!words.length) return failure(['이 시뮬레이터에서는 cat 뒤에 파일 이름을 적어야 합니다. 예) cat notes.txt', '(실제 bash 에서 cat 만 입력하면 키보드 입력을 기다리고, Ctrl+C 로 빠져나옵니다)']);
    const lines = [];
    const errors = [];
    const paths = [];
    for (const word of words) {
      const path = resolvePath(shell, word);
      const entry = shell.files[path];
      if (!entry) errors.push(`cat: ${word}: No such file or directory`);
      else if (entry.type === 'dir') errors.push(`cat: ${word}: Is a directory`);
      else {
        lines.push(...entry.content.replace(/\n$/, '').split('\n'));
        paths.push(path);
      }
      record(world, deviceId, shell, 'cat', { path, ok: entry?.type === 'file' });
    }
    return { lines, errors, sourcePaths: paths };
  }

  // shortcut: 패턴은 정규식이 아니라 글자 그대로 찾음. 점(.)처럼 정규식에서 뜻이 다른 글자를 가르칠 때 정규식으로 바꿈
  function commandGrep(world, deviceId, shell, words, input) {
    const parsed = parseFlags(words, ['i', 'n', 'v']);
    if (parsed.invalid) return failure([`grep: invalid option -- '${parsed.invalid}'`, '이 시뮬레이터의 grep 은 -i, -n, -v 옵션만 지원합니다. (help 참고)']);
    const [pattern, ...fileWords] = parsed.rest;
    if (pattern === undefined) return failure(['Usage: grep [OPTION]... PATTERNS [FILE]...', "예) grep 서버 memo.txt, grep -i ip memo.txt, cat memo.txt | grep 서버"]);
    const sources = [];
    const errors = [];
    if (fileWords.length) {
      for (const word of fileWords) {
        const path = resolvePath(shell, word);
        const entry = shell.files[path];
        if (!entry) errors.push(`grep: ${word}: No such file or directory`);
        else if (entry.type === 'dir') errors.push(`grep: ${word}: Is a directory`);
        else sources.push({ name: word, path, lines: entry.content.replace(/\n$/, '').split('\n') });
      }
    } else if (input) {
      sources.push({ name: '(입력)', path: null, lines: input.lines, upstreamPaths: input.sourcePaths ?? [] });
    } else {
      return failure(['이 시뮬레이터에서는 grep 뒤에 패턴과 파일 이름을 적어야 합니다. 예) grep 서버 memo.txt', '(실제 grep 은 파일이 없으면 키보드 입력을 기다립니다)']);
    }
    const ignoreCase = parsed.flags.has('i');
    const needle = ignoreCase ? pattern.toLowerCase() : pattern;
    const lines = [];
    const matched = [];
    let total = 0;
    for (const source of sources) {
      source.lines.forEach((line, index) => {
        total += 1;
        const found = (ignoreCase ? line.toLowerCase() : line).includes(needle);
        if (found === parsed.flags.has('v')) return;
        matched.push(line);
        const prefix = `${sources.length > 1 ? `${source.name}:` : ''}${parsed.flags.has('n') ? `${index + 1}:` : ''}`;
        lines.push(prefix + line);
      });
    }
    const paths = sources.flatMap(source => (source.path ? [source.path] : source.upstreamPaths));
    record(world, deviceId, shell, 'grep', { pattern, paths, matched, total, piped: !fileWords.length });
    return { lines, errors, sourcePaths: paths };
  }

  /* 네트워크 명령: 장비의 지금 IP, 링크, 서비스 상태를 그대로 읽음 */

  const macText = mac => String(mac ?? '').toLowerCase().replace(/-/g, ':');

  function addressInfo(device) {
    const ip = device.ip ?? {};
    const mask = normalizeMask(ip.mask);
    const addressValue = parseIpv4(ip.address);
    if (addressValue === null || !mask) return null;
    const maskValue = parseIpv4(mask.mask);
    const networkValue = (addressValue & maskValue) >>> 0;
    const broadcastValue = (networkValue | ~maskValue) >>> 0;
    return { address: ip.address, prefix: mask.prefixLength, network: formatIpv4(networkValue), broadcast: formatIpv4(broadcastValue), gateway: ip.gateway || null };
  }

  function commandIp(world, deviceId, shell, words) {
    const device = world.devices[deviceId];
    const parsed = parseFlags(words, ['4']);
    if (parsed.invalid) return failure([`Option "-${parsed.invalid}" is unknown, try "ip -help".`]);
    const [objectWord = '', ...rest] = parsed.rest;
    const isAddress = objectWord.length && 'address'.startsWith(objectWord);
    const isRoute = objectWord.length && 'route'.startsWith(objectWord);
    if (!isAddress && !isRoute) return failure([objectWord ? `Object "${objectWord}" is unknown, try "ip help".` : 'Usage: ip addr, ip route (help 참고)']);
    if (isRoute && rest[0] === 'get') {
      const destination = parseIpv4(rest[1]);
      if (destination === null || rest.length !== 2) return failure(['사용법: ip route get <IPv4>']);
      const route = lookupRoute(world, deviceId, destination);
      if (!route) return failure(['RTNETLINK answers: Network is unreachable']);
      const target = formatIpv4(destination);
      const gateway = route.kind === 'connected' ? null : formatIpv4(route.nextHop);
      record(world, deviceId, shell, 'ip-route-get', { target, gateway });
      return output([`${target}${gateway ? ` via ${gateway}` : ''} dev ${route.portName} src ${device.ip.address}`]);
    }
    if (rest.length && !['show', 'list', 'eth0', 'dev'].includes(rest[0])) return failure([`이 시뮬레이터는 ip ${isAddress ? 'addr' : 'route'} 보기만 지원합니다. 주소를 바꾸려면 IP 설정 화면을 쓰세요.`]);
    const linkUp = deviceHasLink(world, deviceId);
    const info = addressInfo(device);
    if (isAddress) {
      const ipv4Only = parsed.flags.has('4');
      const lines = [
        '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000',
        ...(ipv4Only ? [] : ['    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00']),
        '    inet 127.0.0.1/8 scope host lo',
        '       valid_lft forever preferred_lft forever',
        `2: eth0: <${linkUp ? 'BROADCAST,MULTICAST,UP,LOWER_UP' : 'NO-CARRIER,BROADCAST,MULTICAST,UP'}> mtu 1500 qdisc fq_codel state ${linkUp ? 'UP' : 'DOWN'} group default qlen 1000`,
        ...(ipv4Only ? [] : [`    link/ether ${macText(device.mac)} brd ff:ff:ff:ff:ff:ff`]),
      ];
      if (info) lines.push(`    inet ${info.address}/${info.prefix} brd ${info.broadcast} scope global eth0`, '       valid_lft forever preferred_lft forever');
      record(world, deviceId, shell, 'ip-addr', { address: info?.address ?? null, prefix: info?.prefix ?? null, linkUp });
      return output(lines);
    }
    const lines = [];
    const down = linkUp ? '' : ' linkdown';
    if (info?.gateway) lines.push(`default via ${info.gateway} dev eth0 proto static${down}`);
    if (info) lines.push(`${info.network}/${info.prefix} dev eth0 proto kernel scope link src ${info.address}${down}`);
    record(world, deviceId, shell, 'ip-route', { gateway: info?.gateway ?? null, network: info ? `${info.network}/${info.prefix}` : null, linkUp });
    return output(lines);
  }

  // 이름이면 DNS 로 주소를 찾음. 실패하면 null
  function lookupTarget(world, deviceId, text) {
    const value = parseIpv4(text);
    if (value !== null) return { value, address: formatIpv4(value), name: null };
    const resolved = resolveName(world, deviceId, text);
    return resolved.ok ? { value: parseIpv4(resolved.address), address: resolved.address, name: text } : null;
  }

  const LOCAL_FAILURES = new Set(['no-ip', 'no-link', 'no-route']);

  function commandPing(world, deviceId, shell, words) {
    let count = null;
    const targets = [];
    for (let index = 0; index < words.length; index += 1) {
      const word = words[index];
      if (word === '-c') {
        count = Number(words[index + 1]);
        index += 1;
      } else if (/^-c\d+$/.test(word)) count = Number(word.slice(2));
      else if (word.startsWith('-')) return failure([`ping: 이 시뮬레이터는 -c 옵션만 지원합니다. 예) ping -c 3 192.168.0.1`]);
      else targets.push(word);
    }
    if (count !== null && !(Number.isInteger(count) && count >= 1 && count <= 20)) return failure(['ping: -c 뒤에는 1 부터 20 사이의 횟수를 적으세요. 예) ping -c 3 192.168.0.1']);
    if (!targets.length) return failure(['ping: usage error: Destination address required', '예) ping -c 3 192.168.0.1']);
    const target = lookupTarget(world, deviceId, targets[0]);
    if (!target) {
      record(world, deviceId, shell, 'ping', { target: targets[0], count: count ?? 4, received: 0, success: false, reason: 'name' });
      return failure([`ping: ${targets[0]}: Temporary failure in name resolution`]);
    }
    const sent = count ?? 4;
    const result = sendEchoes(world, deviceId, target.value, sent, `ping -c ${sent} ${target.address}`);
    const firstReason = result.echoes[0].outcome.reason;
    if (LOCAL_FAILURES.has(firstReason)) {
      record(world, deviceId, shell, 'ping', { target: target.address, count: sent, received: 0, success: false, reason: firstReason });
      return failure(['ping: connect: Network is unreachable', firstReason === 'no-link' ? '(랜선이 빠져 있거나 링크가 꺼져 있습니다. ip addr 의 state 를 확인하세요)' : '(이 목적지로 가는 경로가 없습니다. ip route 를 확인하세요)']);
    }
    const times = [];
    let errors = 0;
    const replyLines = [];
    result.echoes.forEach((echo, index) => {
      if (echo.outcome.success && !echo.lost) {
        const time = echo.timeMs + 0.13 + index * 0.07;
        times.push(time);
        replyLines.push(`64 bytes from ${target.address}: icmp_seq=${index + 1} ttl=${echo.outcome.ttl} time=${time.toFixed(2)} ms`);
      } else if (echo.outcome.reason === 'unreachable') {
        errors += 1;
        replyLines.push(`From ${echo.outcome.reporter} icmp_seq=${index + 1} Destination Net Unreachable`);
      }
    });
    const lossPercent = Math.round(((sent - times.length) / sent) * 100);
    const lines = [
      `PING ${target.name ?? target.address} (${target.address}) 56(84) bytes of data.`,
      ...replyLines,
      '',
      `--- ${target.name ?? target.address} ping statistics ---`,
      `${sent} packets transmitted, ${times.length} received, ${errors ? `+${errors} errors, ` : ''}${lossPercent}% packet loss, time ${(sent - 1) * 1001 + 2}ms`,
    ];
    if (times.length) {
      const average = times.reduce((sum, value) => sum + value, 0) / times.length;
      const deviation = Math.sqrt(times.reduce((sum, value) => sum + (value - average) ** 2, 0) / times.length);
      lines.push(`rtt min/avg/max/mdev = ${Math.min(...times).toFixed(3)}/${average.toFixed(3)}/${Math.max(...times).toFixed(3)}/${deviation.toFixed(3)} ms`);
    }
    if (count === null) lines.push('(시뮬레이터: -c 없이 쓰면 4번 보내고 멈춥니다. 실제 리눅스는 Ctrl+C 를 누를 때까지 계속 보냅니다)');
    record(world, deviceId, shell, 'ping', { target: target.address, count: sent, received: times.length, success: times.length > 0, reason: firstReason });
    return output(lines, { animateFrom: 1, animateTo: replyLines.length });
  }

  function commandCurl(world, deviceId, shell, words) {
    let headOnly = false;
    let includeHeaders = false;
    const urls = [];
    for (const word of words) {
      if (word === '-I' || word === '--head') headOnly = true;
      else if (word === '-i' || word === '--include') includeHeaders = true;
      else if (word === '-s' || word === '--silent') continue;
      else if (word.startsWith('-')) return failure([`curl: 이 시뮬레이터는 -I, -i, -s 옵션만 지원합니다. (help 참고)`]);
      else urls.push(word);
    }
    if (!urls.length) return failure(['curl: try \'curl --help\' for more information', '예) curl http://192.168.0.20']);
    const match = /^(?:([a-z]+):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/i.exec(urls[0]);
    if (!match) return failure([`curl: (3) URL using bad/illegal format or missing URL`]);
    const [, scheme = 'http', host, portText = '80'] = match;
    if (scheme.toLowerCase() !== 'http' || portText !== '80') return failure(['이 시뮬레이터의 curl 은 http:// 와 80번 포트만 지원합니다. 예) curl http://198.51.100.20']);
    const target = lookupTarget(world, deviceId, host);
    if (!target) {
      record(world, deviceId, shell, 'curl', { target: host, result: 'dns' });
      return failure([`curl: (6) Could not resolve host: ${host}`]);
    }
    const result = traceConnection(world, deviceId, target.address, 'web', { host });
    if (result.success && result.page) {
      const { title, body } = result.page;
      const html = ['<!DOCTYPE html>', '<html>', `<head><title>${title}</title></head>`, `<body><h1>${title}</h1>`, `<p>${body}</p>`, '</body>', '</html>'];
      const headers = ['HTTP/1.1 200 OK', 'Server: nginx', 'Content-Type: text/html', `Content-Length: ${byteLength(html.join('\n'))}`, ''];
      record(world, deviceId, shell, 'curl', { target: target.address, result: 'ok', code: 200, headOnly });
      return output(headOnly ? headers : includeHeaders ? [...headers, ...html] : html);
    }
    const code = result.stop?.code ?? 'unknown';
    let kind = 'timeout';
    if (['service-off', 'no-web-service', 'not-listening-address'].includes(code)) kind = 'refused';
    else if (LOCAL_FAILURES.has(code) || code === 'no-gateway') kind = 'unreachable';
    record(world, deviceId, shell, 'curl', { target: target.address, result: kind, code });
    if (kind === 'refused') return failure([`curl: (7) Failed to connect to ${host} port 80 after 1 ms: Connection refused`]);
    if (kind === 'unreachable') return failure([`curl: (7) Failed to connect to ${host} port 80 after 0 ms: Network is unreachable`]);
    return failure([`curl: (28) Failed to connect to ${host} port 80 after 130000 ms: Connection timed out`, '(시뮬레이터: 실제로는 2분쯤 기다린 뒤 이 메시지가 나옵니다)']);
  }

  function listeningPorts(world, deviceId) {
    const web = world.devices[deviceId].services?.web;
    const ports = [{ port: 22, name: 'ssh', process: 'sshd', pid: 640, backlog: 128 }];
    if (web && web.running !== false) ports.push({ port: 80, name: 'http', process: 'nginx', pid: 812, backlog: 511, address: web.listenAddress });
    return ports;
  }

  function commandSs(world, deviceId, shell, words, sudo) {
    const longNames = { '--listening': 'l', '--tcp': 't', '--numeric': 'n', '--processes': 'p', '--all': 'a' };
    const expanded = words.map(word => (longNames[word] ? `-${longNames[word]}` : word));
    const parsed = parseFlags(expanded, ['l', 't', 'n', 'p', 'a']);
    if (parsed.invalid) return failure([`ss: invalid option -- '${parsed.invalid}'`, '이 시뮬레이터의 ss 는 -l, -t, -n, -p, -a 옵션만 지원합니다. 예) ss -ltn']);
    if (parsed.rest.length) return failure(['이 시뮬레이터의 ss 는 필터 조건을 지원하지 않습니다. 예) ss -ltn']);
    const { flags } = parsed;
    const showListening = flags.has('l') || flags.has('a');
    const ports = showListening ? listeningPorts(world, deviceId) : [];
    const withNetid = !flags.has('t');
    const header = `${withNetid ? 'Netid '.padEnd(7) : ''}${'State'.padEnd(8)}${'Recv-Q'.padEnd(8)}${'Send-Q'.padEnd(8)}${'Local Address:Port'.padStart(20)}  ${'Peer Address:Port'.padEnd(19)}Process`;
    const rows = ports.map(item => {
      const local = `${item.address ?? '0.0.0.0'}:${flags.has('n') ? item.port : item.name}`;
      const process = flags.has('p') && sudo ? `users:(("${item.process}",pid=${item.pid},fd=6))` : '';
      return `${withNetid ? 'tcp'.padEnd(7) : ''}${'LISTEN'.padEnd(8)}${'0'.padEnd(8)}${String(item.backlog).padEnd(8)}${local.padStart(20)}  ${'0.0.0.0:*'.padEnd(19)}${process}`;
    });
    const notes = [];
    if (!showListening) notes.push('(지금 연결된 TCP 연결이 없습니다. -l 을 붙이면 연결을 기다리는 LISTEN 포트가 보입니다. 예) ss -ltn)');
    if (flags.has('p') && !sudo) notes.push('(다른 사용자의 프로세스 이름은 sudo 를 붙여야 보입니다. 예) sudo ss -ltnp)');
    record(world, deviceId, shell, 'ss', { listening: ports.map(item => item.port), webAddress: ports.find(item => item.port === 80)?.address ?? null, listen: showListening });
    return output([header, ...rows, ...notes]);
  }

  function commandSystemctl(world, deviceId, shell, words, sudo) {
    const [action, unitWord] = words;
    const actions = ['status', 'start', 'stop', 'restart', 'is-active'];
    if (!actions.includes(action) || !unitWord) return failure(['이 시뮬레이터의 systemctl 은 status, start, stop, restart, is-active 와 nginx 만 지원합니다. 예) sudo systemctl start nginx']);
    const unit = unitWord.replace(/\.service$/, '');
    const device = world.devices[deviceId];
    if (unit !== 'nginx' || !device.services?.web) return failure([`Unit ${unit}.service could not be found.`]);
    const running = () => device.services.web.running !== false;
    if (action === 'status' || action === 'is-active') {
      record(world, deviceId, shell, 'systemctl', { action, running: running() });
      if (action === 'is-active') return output([running() ? 'active' : 'inactive']);
      return output([
        `${running() ? '●' : '○'} nginx.service - A high performance web server and a reverse proxy server`,
        '     Loaded: loaded (/lib/systemd/system/nginx.service; enabled; vendor preset: enabled)',
        `     Active: ${running() ? 'active (running) since Tue 2026-12-08 09:00:00 KST' : 'inactive (dead)'}`,
      ]);
    }
    if (!sudo) {
      record(world, deviceId, shell, 'systemctl', { action, denied: true, running: running() });
      return failure([`Failed to ${action} nginx.service: Interactive authentication required.`, '(서비스를 켜고 끄려면 관리자 권한이 필요합니다. 앞에 sudo 를 붙이세요. 예) sudo systemctl start nginx)']);
    }
    FreeLab.setWebService(world, deviceId, action !== 'stop');
    record(world, deviceId, shell, 'systemctl', { action, running: running() });
    return output([]);
  }

  // 한 단계 명령. input 은 앞 명령의 출력 (파이프)
  function runOne(world, deviceId, shell, words, sudo, input) {
    const [name, ...rest] = words;
    const device = world.devices[deviceId];
    switch (name) {
      case 'help': return output(HELP_LINES);
      case 'clear': return output([], { clear: true });
      case 'pwd': record(world, deviceId, shell, 'pwd', {}); return output([shell.cwd]);
      case 'whoami': return output([sudo ? 'root' : shell.user]);
      case 'hostname': return output([device.hostName.toLowerCase()]);
      case 'ls': return commandLs(world, deviceId, shell, rest);
      case 'cd': return commandCd(world, deviceId, shell, rest);
      case 'cat': return commandCat(world, deviceId, shell, rest);
      case 'grep': return commandGrep(world, deviceId, shell, rest, input);
      case 'ip': return commandIp(world, deviceId, shell, rest);
      case 'ping': return commandPing(world, deviceId, shell, rest);
      case 'curl': return commandCurl(world, deviceId, shell, rest);
      case 'ss': return commandSs(world, deviceId, shell, rest, sudo);
      case 'web-bind': {
        const device = world.devices[deviceId];
        const [address] = rest;
        if (!sudo || !device.services?.web || rest.length !== 1 || !['0.0.0.0', '127.0.0.1', device.ip.address].includes(address)) {
          return failure(['실습용 사용법: sudo web-bind <서버 IPv4 또는 0.0.0.0>']);
        }
        device.services.web.listenAddress = address;
        return output([`웹 서비스 수신 주소: ${address}:80`]);
      }
      case 'systemctl': return commandSystemctl(world, deviceId, shell, rest, sudo);
      default: {
        const hint = FOREIGN_HINTS[name.toLowerCase()];
        record(world, deviceId, shell, 'unknown', { name });
        return failure([`${name}: command not found`, hint ? `(도움말: ${hint})` : '(help 를 입력하면 이 터미널에서 쓸 수 있는 명령이 보입니다)']);
      }
    }
  }

  // 터미널 한 줄을 실행함. 화면에 찍을 lines 와 clear, ping 응답 줄 범위(animateFrom, animateTo)를 돌려줌
  function runCommand(world, deviceId, commandText) {
    const shell = shellOf(world, deviceId);
    const text = String(commandText ?? '').trim();
    if (!text) return { lines: [] };
    const split = splitPipeline(text);
    if (split.error) return { lines: [split.error] };
    const errors = [];
    let result = null;
    for (const [index, segment] of split.segments.entries()) {
      const words = [...segment];
      const sudo = words[0] === 'sudo';
      if (sudo) words.shift();
      if (!words.length) return { lines: ['usage: sudo 명령    예) sudo systemctl start nginx'] };
      if (index > 0 && words[0] !== 'grep') return { lines: ['이 시뮬레이터에서는 | 뒤에 grep 만 쓸 수 있습니다. 예) cat memo.txt | grep 서버'] };
      result = runOne(world, deviceId, shell, words, sudo, index > 0 ? result : null);
      errors.push(...result.errors);
      if (result.clear) return { lines: [], clear: true };
    }
    const piped = split.segments.length > 1;
    return {
      lines: [...errors, ...result.lines],
      ...(!piped && result.animateFrom !== undefined ? { animateFrom: result.animateFrom + errors.length, animateTo: result.animateTo + errors.length } : {}),
    };
  }

  function welcomeLines(world, deviceId) {
    const device = world.devices[deviceId];
    return [
      `${device.name} (${device.hostName}) 에 접속했습니다. 리눅스 셸(bash) 시뮬레이터입니다.`,
      '명령은 이 앱 안에서만 흉내 내며, 내 컴퓨터에서 실행되지 않습니다. help 를 입력하면 쓸 수 있는 명령과 옵션이 보입니다.',
      '',
    ];
  }

  return { isLinux, shellOf, setupShell, resolvePath, displayPath, prompt, runCommand, welcomeLines, HELP_LINES };
})();

/* ---------- 리눅스 터미널 실습실 시작 구성과 실습 세 개 ---------- */

const LINUX_LAB_FILES = {
  guided: {
    user: 'student',
    memoDirectory: '/home/student/lab/memo',
    memoFile: '/home/student/lab/memo/work-memo.txt',
    targetLine: '2. 외부 웹 서버 주소: 198.51.100.20',
    answer: '198.51.100.20',
    options: ['198.51.100.20', '192.168.0.1', '203.0.113.10', '192.168.0.50'],
    files: {
      '/home/student/notes.txt': '오늘 할 일: lab 폴더 안의 업무 메모를 확인합니다.\n',
      '/home/student/downloads': null,
      '/home/student/lab/readme.txt': '업무 메모는 memo 폴더에 있습니다.\n',
      '/home/student/lab/network': null,
      '/home/student/lab/memo/work-memo.txt': '[업무 메모] 2026-12-08 네트워크팀\n1. 3층 프린터 토너 교체 요청\n2. 외부 웹 서버 주소: 198.51.100.20\n3. 웹 서버 담당자: 김서버 (내선 2040)\n4. 백업은 금요일 18시\n5. 사무실 공유기 주소: 192.168.0.1\n',
      '/home/student/.bashrc': '# 셸 설정 파일 (ls -a 로만 보임)\n',
    },
  },
  review: {
    user: 'intern',
    memoDirectory: '/home/intern/work/2026/team',
    memoFile: '/home/intern/work/2026/team/team-memo.txt',
    targetLine: 'DNS 서버 주소: 192.168.0.53',
    answer: '192.168.0.53',
    options: ['192.168.0.53', '192.168.0.1', '8.8.8.8', '192.168.0.250'],
    files: {
      '/home/intern/todo.txt': '할 일: 팀 메모에서 DNS 서버 주소 찾기\n',
      '/home/intern/work/2025/team/team-memo.txt': '(지난해 메모) DNS 서버 주소: 192.168.0.250 (폐기됨)\n',
      '/home/intern/work/2026/personal/diary.txt': '개인 메모입니다.\n',
      '/home/intern/work/2026/team/team-memo.txt': '[팀 메모] 2026 운영팀\n프린터 주소: 192.168.0.50\nDNS 서버 주소: 192.168.0.53\n공유기 주소: 192.168.0.1\n점검일: 매월 첫째 월요일\n',
    },
  },
};

const LINUX_SERVER_FILES = {
  '/home/admin/README.txt': '웹 서버 관리 메모\n웹 서비스 이름: nginx (80번 포트)\n상태 보기: systemctl status nginx\n켜기: sudo systemctl start nginx\n',
  '/var/www/html/index.html': '<h1>www.example.com</h1>\n',
};

// 소규모 사무실 복제에서 PC1, PC2, 웹 서버를 리눅스로 바꿈. variant 로 실습별 복습 장비 이름과 주소를 바꿈
FreeLab.registerStart('linux-office', variant => {
  const world = FreeLab.officeWorld();
  const api = NetEngine.createSetupApi(world);
  const filesReview = variant === 'files-review';
  const lab1 = filesReview ? LINUX_LAB_FILES.review : LINUX_LAB_FILES.guided;
  LinuxLab.setupShell(world, 'pc1', { user: lab1.user, files: lab1.files });
  LinuxLab.setupShell(world, 'pc2', { user: 'student' });
  LinuxLab.setupShell(world, 'web', { user: 'admin', files: LINUX_SERVER_FILES });
  for (const deviceId of ['pc1', 'pc2']) world.devices[deviceId].description = '리눅스 PC 입니다. 구성도 탭에서 누르면 터미널(리눅스 셸)이 열립니다.';
  world.devices.web.description = '리눅스 웹 서버입니다. 웹 서비스 이름은 nginx 이고 80번 포트를 씁니다.';
  if (filesReview) Object.assign(world.devices.pc1, { hostName: 'DEV01', name: '개발 PC DEV01' });
  if (variant === 'net-review') {
    // 사무실 대역을 10.20.30.0/25 로 바꾸고 웹 서버 주소도 바꿈
    Object.assign(world.devices.pc1, { hostName: 'SALES-PC', name: '영업팀 PC' });
    api.setIp('pc1', '10.20.30.45', '255.255.255.128', { gateway: '10.20.30.126' });
    api.setIp('pc2', '10.20.30.46', '255.255.255.128', { gateway: '10.20.30.126' });
    api.setIp('printer', '10.20.30.50', '255.255.255.128', { gateway: '10.20.30.126' });
    api.configureInterface('r1', 'Gi0/0', '10.20.30.126', '255.255.255.128');
    FreeLab.setPat(world, 'r1', '10.20.30.0', '255.255.255.128', 'Gi0/1');
    api.setIp('web', '198.51.100.80', '255.255.255.0', { gateway: '198.51.100.1' });
  }
  if (variant === 'web' || variant === 'web-review') FreeLab.setWebService(world, 'web', false);
  if (variant === 'web-review') {
    Object.assign(world.devices.web, { hostName: 'SHOP-WEB', name: '쇼핑몰 웹 서버' });
    api.setIp('web', '198.51.100.80', '255.255.255.0', { gateway: '198.51.100.1' });
    world.devices.web.services.web = { ...world.devices.web.services.web, title: 'shop.example.com' };
  }
  world.events = [];
  NetEngine.refreshNetworkState(world);
  return world;
});

const LINUX_TERMS = [
  { term: '셸', english: 'shell, bash', meaning: '명령을 글자로 입력받아 실행하는 프로그램입니다. 리눅스에서는 bash 를 많이 씁니다.' },
  { term: '프롬프트', english: 'prompt', meaning: '<code>student@pc1:~$</code> 처럼 입력을 기다리는 표시입니다. 사용자@장비:현재폴더$ 순서입니다. 라우터 콘솔은 <code>R1#</code> 처럼 생겼습니다.' },
  { term: '경로', english: 'path', meaning: '파일이나 폴더의 위치입니다. / 로 시작하면 맨 위부터 적은 절대 경로, 아니면 지금 폴더 기준 상대 경로입니다.' },
  { term: '홈 폴더', english: 'home directory, ~', meaning: '사용자마다 주어지는 개인 폴더입니다. ~ 로 줄여 씁니다. 예: /home/student' },
  { term: '옵션', english: 'option', meaning: '명령 뒤에 붙이는 - 로 시작하는 글자입니다. ls -l 의 -l 처럼 출력 모양이나 동작을 바꿉니다.' },
  { term: '파이프', english: 'pipe, |', meaning: '앞 명령의 출력을 뒤 명령의 입력으로 넘깁니다. 예: cat memo.txt | grep 서버' },
  { term: '인터페이스', english: 'interface', meaning: '랜카드처럼 네트워크에 연결되는 장치입니다. 리눅스에서는 eth0, 자기 자신용 lo 처럼 이름이 붙습니다.' },
  { term: '기본 게이트웨이', english: 'default gateway', meaning: '다른 네트워크로 갈 때 거치는 라우터 주소입니다. ip route 의 default via 뒤에 있습니다.' },
  { term: 'LISTEN', english: 'listening port', meaning: '서비스가 특정 포트로 들어올 연결을 기다리는 상태입니다. 웹 서비스는 보통 80번에서 기다립니다.' },
];

const linuxEventsSinceStep = (context, deviceId, command) => context.eventsSinceStep('linux').filter(event => event.deviceId === deviceId && event.command === command);
const pcWhere = '구성도 탭에서 PC1 을 눌러 연 터미널 (창 제목에 리눅스 셸 표시)';
const webWhere = '구성도 탭에서 외부 웹 서버(WEB)를 눌러 연 터미널';
const linuxGuide = (text, what, where, look) => ({ os: 'linux', text, what, where, look });

// 실습 1 의 단계. 안내와 복습이 같은 판정 함수를 쓰고 파일 위치만 다름
const memoGrepCheck = files => context => linuxEventsSinceStep(context, 'pc1', 'grep')
  .some(event => event.paths.includes(files.memoFile) && event.matched.includes(files.targetLine) && event.matched.length < event.total);

const LINUX_FILES_LAB = {
  id: 'linux-files',
  number: null,
  free: true,
  linux: true,
  start: 'linux-office',
  group: '리눅스 터미널 실습실',
  title: '리눅스 1: 터미널에서 파일 찾기',
  goal: 'pwd, ls, cd 로 실습 폴더를 찾아가고 cat 으로 업무 메모를 읽은 뒤, grep 으로 외부 웹 서버 주소가 적힌 줄만 찾습니다.',
  situation: 'PC1 은 리눅스 PC 입니다. 홈 폴더 어딘가의 업무 메모에 외부 웹 서버 주소가 적혀 있습니다. 구성도 탭에서 PC1 을 누르면 터미널이 열립니다.',
  terms: LINUX_TERMS,
  steps: [
    {
      id: 'pwd',
      instruction: '구성도 탭에서 <strong>PC1</strong> 을 눌러 터미널을 열고, 지금 위치를 확인하세요.',
      command: linuxGuide('pwd', '지금 내가 있는 폴더(현재 위치)의 전체 경로를 보여 줍니다.', pcWhere, '/home/student 처럼 / 로 시작하는 한 줄. 맨 끝 student 가 지금 폴더 이름입니다.'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'pwd').length > 0,
      hints: ['터미널은 PC1 을 눌렀을 때 열리는 창입니다. 제목에 "리눅스 셸 (bash)"이 보이면 맞습니다.', 'pwd 를 입력하고 Enter 를 누릅니다.'],
      answer: 'pwd',
      explanation: '/home/student 는 student 사용자의 홈 폴더입니다. 프롬프트의 ~ 가 바로 이 폴더를 줄여 쓴 것입니다.',
    },
    {
      id: 'ls',
      instruction: '홈 폴더에 무엇이 있는지 목록을 보세요.',
      command: linuxGuide('ls', '폴더 안의 파일과 폴더 이름을 보여 줍니다.', pcWhere, '이름 끝에 / 가 붙은 것이 폴더입니다. lab/ 폴더를 찾으세요. (ls -l 은 자세히, ls -a 는 숨은 파일까지)'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'ls').some(event => event.path === context.linuxShell('pc1')?.home),
      hints: ['ls 만 입력하면 지금 폴더의 목록이 나옵니다.', 'ls, ls -l, ls ~ 모두 됩니다.'],
      answer: 'ls',
      explanation: 'downloads/, lab/ 같은 폴더와 notes.txt 파일이 있습니다. 업무 메모는 lab 폴더 안에 있을 것 같습니다.',
    },
    {
      id: 'cd',
      instruction: 'lab 폴더 안의 <strong>memo</strong> 폴더로 이동하세요. 중간에 <code>ls lab</code> 으로 안을 들여다봐도 됩니다.',
      command: linuxGuide('cd lab/memo', '현재 위치를 다른 폴더로 옮깁니다. 한 칸씩 cd lab, cd memo 로 가도 됩니다.', pcWhere, '출력은 없습니다. 프롬프트가 student@pc1:~/lab/memo$ 로 바뀌면 도착한 것입니다. 잘못 들어가면 cd .. 로 한 칸 위로 나옵니다.'),
      check: context => context.linuxShell('pc1')?.cwd === LINUX_LAB_FILES.guided.memoDirectory,
      hints: ['ls lab 으로 lab 폴더 안을 보면 memo/ 가 있습니다.', 'cd lab/memo 또는 cd lab 다음 cd memo. 프롬프트의 경로를 보세요.'],
      answer: 'cd lab/memo',
      explanation: '판정은 입력한 글자가 아니라 지금 위치(/home/student/lab/memo)로 했습니다. 상대 경로, 절대 경로, 한 칸씩 이동 모두 같은 결과입니다.',
    },
    {
      id: 'cat',
      instruction: 'memo 폴더의 업무 메모 파일 내용을 읽으세요. 파일 이름은 ls 로 확인합니다.',
      command: linuxGuide('cat work-memo.txt', '파일 내용을 화면에 그대로 출력합니다.', pcWhere, '메모의 모든 줄이 나옵니다. 그중 외부 웹 서버 주소가 적힌 줄이 있습니다.'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'cat').some(event => event.ok && event.path === LINUX_LAB_FILES.guided.memoFile),
      hints: ['ls 로 보면 work-memo.txt 가 있습니다.', 'cat work-memo.txt'],
      answer: 'cat work-memo.txt',
      explanation: '메모는 여섯 줄입니다. 파일이 길면 필요한 줄만 골라 보는 것이 편합니다. 다음 단계에서 grep 을 씁니다.',
    },
    {
      id: 'grep',
      instruction: '메모에서 <strong>외부 웹 서버 주소가 적힌 줄만</strong> 걸러 보세요.',
      command: linuxGuide('grep "웹 서버" work-memo.txt', '파일에서 패턴(찾을 글자)이 들어 있는 줄만 출력합니다. 패턴에 공백이 있으면 따옴표로 묶습니다.', pcWhere, '걸러진 줄 중 "외부 웹 서버 주소:" 뒤의 IP 주소. (grep 198 work-memo.txt, cat work-memo.txt | grep 서버 도 됩니다)'),
      check: memoGrepCheck(LINUX_LAB_FILES.guided),
      hints: ['grep 뒤에 찾을 글자, 그 뒤에 파일 이름을 적습니다.', 'grep "웹 서버" work-memo.txt 를 입력하면 두 줄이 나옵니다. 그중 주소가 있는 줄을 보세요.'],
      answer: 'grep "웹 서버" work-memo.txt',
      explanation: '전체 여섯 줄 중 패턴이 든 줄만 나왔습니다. 로그처럼 수천 줄인 파일에서도 같은 방법으로 필요한 줄을 찾습니다.',
    },
    {
      id: 'answer',
      instruction: '찾은 정보를 답하세요.',
      quiz: { question: '업무 메모에 적힌 외부 웹 서버 주소는 무엇입니까?', options: LINUX_LAB_FILES.guided.options, answer: LINUX_LAB_FILES.guided.answer },
      hints: ['grep 결과의 "외부 웹 서버 주소:" 뒤를 보세요.', '공유기 주소와 헷갈리지 않게 줄 전체를 읽습니다.'],
      answer: LINUX_LAB_FILES.guided.answer,
      explanation: '198.51.100.20 이 외부 웹 서버 주소입니다. 다음 실습에서 이 주소로 ping 과 웹 접속을 해 봅니다.',
    },
  ],
  summary: 'pwd 로 위치를 확인하고, ls 로 보고, cd 로 옮기고, cat 으로 읽고, grep 으로 필요한 줄만 찾았습니다. 리눅스 장비를 다루는 거의 모든 작업이 이 다섯 명령에서 시작합니다.',
  reportLabels: { symptom: '목표', evidence: '사용한 명령과 결과', cause: '찾은 정보', fix: '배운 점' },
  report: {
    symptom: '업무 메모에서 외부 웹 서버 주소 찾기',
    evidence: 'pwd → /home/student, ls → lab/, cd lab/memo → 프롬프트 ~/lab/memo, cat work-memo.txt → 메모 여섯 줄, grep "웹 서버" → 주소 줄',
    cause: '외부 웹 서버 주소: 198.51.100.20',
    fix: '위치 확인(pwd) → 목록(ls) → 이동(cd) → 읽기(cat) → 찾기(grep) 순서',
  },
  review: {
    start: 'linux-office:files-review',
    situation: '새로 받은 개발 PC DEV01 에 intern 사용자로 로그인했습니다. 목표: 올해 팀 메모에서 DNS 서버 주소를 찾아 답하세요. 폴더 위치는 알려 주지 않습니다.',
    steps: [
      {
        id: 'r-find',
        instruction: '올해(2026) 팀 메모가 있는 폴더로 이동하세요.',
        command: linuxGuide('cd work/2026/team', '폴더를 옮깁니다. 모르는 폴더는 ls 로 먼저 들여다봅니다.', '구성도 탭에서 DEV01 을 눌러 연 터미널', '프롬프트가 ~/work/2026/team 으로 바뀝니다.'),
        check: context => context.linuxShell('pc1')?.cwd === LINUX_LAB_FILES.review.memoDirectory,
        hints: ['ls 로 홈 폴더를 보고, 연도와 팀이 들어간 폴더를 따라가 보세요. 2025 는 지난해입니다.', 'work → 2026 → team 순서입니다.'],
        answer: 'cd work/2026/team',
        explanation: '지난해(2025) 폴더에도 같은 이름의 메모가 있습니다. 위치를 확인하지 않으면 엉뚱한 파일을 읽게 됩니다.',
      },
      {
        id: 'r-grep',
        instruction: '팀 메모에서 DNS 서버 주소가 적힌 줄만 걸러 보세요.',
        command: linuxGuide('grep DNS team-memo.txt', '패턴이 든 줄만 봅니다.', '구성도 탭에서 DEV01 을 눌러 연 터미널', 'DNS 서버 주소 줄.'),
        check: memoGrepCheck(LINUX_LAB_FILES.review),
        hints: ['grep 뒤에 찾을 글자와 파일 이름을 적습니다.', 'grep DNS team-memo.txt'],
        answer: 'grep DNS team-memo.txt',
        explanation: '올해 메모의 DNS 줄만 남았습니다.',
      },
      {
        id: 'r-answer',
        instruction: '찾은 주소를 답하세요.',
        quiz: { question: '올해 팀 메모의 DNS 서버 주소는 무엇입니까?', options: LINUX_LAB_FILES.review.options, answer: LINUX_LAB_FILES.review.answer },
        hints: ['grep 결과를 보세요.', '2025 폴더의 주소는 폐기된 주소입니다.'],
        answer: LINUX_LAB_FILES.review.answer,
        explanation: '192.168.0.53 입니다.',
      },
    ],
    summary: '처음 보는 폴더 구조에서도 ls 로 보고 cd 로 옮기며 위치를 좁히고, grep 으로 필요한 줄만 찾았습니다.',
    report: {
      symptom: '올해 팀 메모에서 DNS 서버 주소 찾기',
      evidence: 'ls, cd 로 ~/work/2026/team 도착, grep DNS team-memo.txt',
      cause: 'DNS 서버 주소: 192.168.0.53',
      fix: '같은 이름의 지난해 메모와 구분하려고 폴더 경로를 확인함',
    },
  },
};

// 실습 2: 주소, 경로, ping. 답은 지금 장비 상태에서 계산하므로 복습에서 주소가 바뀌어도 같은 단계를 씀
const pcAddressAnswer = context => {
  const ip = context.ipOf('pc1');
  const prefix = NetEngine.normalizeMask(ip.mask)?.prefixLength;
  return `${ip.address}/${prefix}`;
};
const addressQuiz = (id, question) => ({
  id,
  instruction: '찾은 정보를 답하세요.',
  quiz: {
    question,
    options: context => {
      const ip = context.ipOf('pc1');
      return [pcAddressAnswer(context), `${ip.address}/16`, '127.0.0.1/8', `${ip.gateway}/24`].sort();
    },
    answer: pcAddressAnswer,
  },
  hints: ['ip addr 출력의 eth0 부분, inet 으로 시작하는 줄을 보세요.', 'lo 의 127.0.0.1 은 장비 자기 자신용 주소라서 답이 아닙니다.'],
  answer: pcAddressAnswer,
  explanation: 'inet 뒤의 주소/숫자가 IPv4 주소와 접두사(서브넷 마스크를 1 의 개수로 적은 것)입니다.',
});
const gatewayQuiz = (id, question) => ({
  id,
  instruction: '찾은 정보를 답하세요.',
  quiz: {
    question,
    options: context => {
      const ip = context.ipOf('pc1');
      return [ip.gateway, ip.address, '0.0.0.0', '127.0.0.1'].sort();
    },
    answer: context => context.ipOf('pc1').gateway,
  },
  hints: ['ip route 출력에서 default 로 시작하는 줄을 보세요.', 'default via 바로 뒤가 기본 게이트웨이입니다.'],
  answer: context => context.ipOf('pc1').gateway,
  explanation: 'default 는 "다른 경로에 안 맞는 모든 목적지"입니다. 그런 패킷은 via 뒤의 라우터로 보냅니다.',
});
const webAddressOf = context => context.ipOf('web').address;
const pingWebCheck = context => linuxEventsSinceStep(context, 'pc1', 'ping').some(event => event.success && event.target === webAddressOf(context));

const LINUX_NET_LAB = {
  id: 'linux-net',
  number: null,
  free: true,
  linux: true,
  start: 'linux-office',
  group: '리눅스 터미널 실습실',
  title: '리눅스 2: 리눅스 PC 의 네트워크 상태 확인하기',
  goal: 'ip addr 로 IPv4 주소, ip route 로 기본 게이트웨이를 찾고 ping -c 3 으로 웹 서버까지 연결되는지 확인합니다. 랜선을 뽑았다 꽂아 터미널 결과가 바뀌는 것도 봅니다.',
  situation: '리눅스 PC1 이 사무실 네트워크에 연결되어 있습니다. 외부 웹 서버는 198.51.100.20 입니다.',
  terms: LINUX_TERMS,
  steps: [
    {
      id: 'ip-addr',
      instruction: 'PC1 터미널에서 랜카드(인터페이스)와 IPv4 주소를 보세요.',
      command: linuxGuide('ip addr', '장비의 인터페이스(lo, eth0)와 각 주소를 보여 줍니다. ip a 로 줄여 써도 됩니다.', pcWhere, '2: eth0 의 state UP 과, inet 으로 시작하는 줄의 주소/접두사.'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'ip-addr').length > 0,
      hints: ['ip 다음에 한 칸 띄고 addr 를 적습니다.', 'ip addr (또는 ip a)'],
      answer: 'ip addr',
      explanation: 'lo 는 장비 자기 자신용(127.0.0.1), eth0 이 랜선이 꽂힌 랜카드입니다.',
    },
    addressQuiz('ip-addr-answer', 'PC1 의 eth0 IPv4 주소와 접두사는 무엇입니까?'),
    {
      id: 'ip-route',
      instruction: '경로 표에서 기본 게이트웨이를 확인하세요.',
      command: linuxGuide('ip route', '이 PC 가 목적지마다 어디로 보내는지(경로 표)를 보여 줍니다. ip r 로 줄여 써도 됩니다.', pcWhere, 'default via 뒤의 주소가 기본 게이트웨이, 192.168.0.0/24 dev eth0 줄은 같은 사무실 네트워크로 바로 보낸다는 뜻.'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'ip-route').length > 0,
      hints: ['ip 다음에 route 를 적습니다.', 'ip route (또는 ip r)'],
      answer: 'ip route',
      explanation: '같은 네트워크(192.168.0.0/24)는 eth0 으로 바로, 나머지는 모두 공유기(192.168.0.1)로 보냅니다.',
    },
    gatewayQuiz('ip-route-answer', 'PC1 의 기본 게이트웨이는 무엇입니까?'),
    {
      id: 'ping',
      instruction: 'PC1 에서 외부 웹 서버(198.51.100.20)로 ping 을 <strong>3번</strong> 보내 연결을 확인하세요.',
      command: linuxGuide('ping -c 3 198.51.100.20', 'ICMP Echo 를 보내 응답이 오는지 봅니다. -c 3 은 3번만 보내고 멈추라는 옵션입니다.', pcWhere, '64 bytes from ... 응답 줄과 마지막 통계의 "3 received, 0% packet loss".'),
      check: pingWebCheck,
      hints: ['리눅스 ping 은 -c 를 안 붙이면 Ctrl+C 를 누를 때까지 계속 보냅니다.', 'ping -c 3 198.51.100.20'],
      answer: 'ping -c 3 198.51.100.20',
      explanation: '응답이 왔으므로 PC1 에서 웹 서버까지 IP 통신이 됩니다. ttl 값은 지나온 라우터 수만큼 줄어든 값입니다.',
    },
    {
      id: 'unplug',
      instruction: '이제 구성도의 상태를 바꿔 봅니다. <strong>장비 목록</strong> 탭에서 PC1 의 랜선을 뽑은 뒤, 터미널에서 다시 <code>ip addr</code> 를 실행하세요.',
      command: linuxGuide('ip addr', '바뀐 링크 상태를 다시 봅니다.', pcWhere, 'eth0 줄의 NO-CARRIER 와 state DOWN.'),
      check: context => linuxEventsSinceStep(context, 'pc1', 'ip-addr').some(event => !event.linkUp),
      hints: ['장비 목록 탭의 PC1 칸에 "뽑기" 버튼이 있습니다. 3D 에서 커넥터를 눌러도 됩니다.', '뽑은 다음 ip addr'],
      answer: '장비 목록에서 PC1 랜선 뽑기 → ip addr',
      explanation: '터미널은 구성도와 같은 장비 상태를 읽습니다. 랜선이 빠지면 NO-CARRIER, state DOWN 이 되고 ping 은 Network is unreachable 로 실패합니다.',
    },
    {
      id: 'replug',
      instruction: '랜선을 원래 자리(스위치 SW1 Fa0/1)에 다시 꽂고, ping -c 3 으로 다시 연결을 확인하세요.',
      command: linuxGuide('ping -c 3 198.51.100.20', '복구 후 다시 확인합니다.', pcWhere, '응답 줄과 0% packet loss.'),
      check: context => context.linkUp('pc1', 'eth0') && pingWebCheck(context),
      hints: ['장비 목록 탭에서 빠진 랜선 끝을 고른 뒤 PC1 eth0 에 꽂습니다. 화면 아래 안내 줄을 따라 하면 됩니다.', '꽂은 뒤 ip addr 로 state UP 을 보고 ping -c 3 198.51.100.20'],
      answer: '랜선 다시 꽂기 → ping -c 3 198.51.100.20',
      explanation: '링크가 돌아오자 같은 명령이 다시 성공했습니다. 장애를 고친 뒤에는 처음 실패했던 명령으로 다시 확인합니다.',
    },
  ],
  summary: 'ip addr 로 주소와 링크 상태, ip route 로 기본 게이트웨이, ping -c 로 상대까지의 연결을 확인했습니다. 터미널 결과는 지금 장비 상태를 그대로 보여 줘서, 랜선을 뽑으면 바로 DOWN 으로 바뀝니다.',
  reportLabels: { symptom: '목표', evidence: '확인한 출력', cause: '판단', fix: '상태를 바꿔 본 결과' },
  report: {
    symptom: '리눅스 PC1 의 주소, 게이트웨이, 웹 서버 연결 확인',
    evidence: context => `ip addr: eth0 ${pcAddressAnswer(context)}, ip route: default via ${context.ipOf('pc1').gateway}, ping -c 3 ${webAddressOf(context)}: 응답 받음`,
    cause: '주소와 게이트웨이가 맞고, 웹 서버까지 IP 통신이 됨',
    fix: '랜선을 뽑자 eth0 이 NO-CARRIER, state DOWN 이 되고 ping 실패. 다시 꽂자 ping 성공',
  },
  review: {
    start: 'linux-office:net-review',
    situation: '영업팀 PC(SALES-PC)를 점검합니다. 목표: 이 PC 의 IPv4 주소와 접두사, 기본 게이트웨이를 찾아 답하고, 쇼핑몰 웹 서버(198.51.100.80)까지 연결되는지 3번 ping 으로 확인하세요.',
    steps: [
      { ...addressQuiz('r-address', 'SALES-PC 의 eth0 IPv4 주소와 접두사는 무엇입니까?'), command: linuxGuide('ip addr', '주소 보기', '구성도 탭에서 SALES-PC 를 눌러 연 터미널', 'eth0 의 inet 줄') },
      { ...gatewayQuiz('r-gateway', 'SALES-PC 의 기본 게이트웨이는 무엇입니까?'), command: linuxGuide('ip route', '경로 표 보기', '구성도 탭에서 SALES-PC 를 눌러 연 터미널', 'default via 줄') },
      {
        id: 'r-ping',
        instruction: '웹 서버까지 연결되는지 3번 ping 으로 확인하세요.',
        command: linuxGuide('ping -c 3 198.51.100.80', '연결 확인', '구성도 탭에서 SALES-PC 를 눌러 연 터미널', '0% packet loss'),
        check: pingWebCheck,
        hints: ['ping 에 횟수 옵션을 붙입니다.', 'ping -c 3 198.51.100.80'],
        answer: 'ping -c 3 198.51.100.80',
        explanation: '응답이 왔으므로 연결됩니다.',
      },
    ],
    summary: '주소 대역(/25)과 게이트웨이(.126)가 바뀌어도 같은 명령과 같은 읽는 법으로 확인했습니다.',
    report: {
      symptom: 'SALES-PC 의 주소, 게이트웨이, 웹 서버 연결 확인',
      evidence: context => `ip addr: ${pcAddressAnswer(context)}, ip route: default via ${context.ipOf('pc1').gateway}, ping -c 3 ${webAddressOf(context)}`,
      cause: '/25 대역이라 게이트웨이가 .126 임',
      fix: '변경 없음 (점검만)',
    },
  },
};

// 실습 3: 기존 "ping 은 되는데 웹페이지가 안 열려요"를 리눅스 명령으로
const curlResult = (context, result) => linuxEventsSinceStep(context, 'pc1', 'curl').some(event => event.target === webAddressOf(context) && event.result === result);
const ssOnWeb = (context, wantPort80) => linuxEventsSinceStep(context, 'web', 'ss').some(event => event.listen && event.listening.includes(80) === wantPort80);
const webEvidenceText = context => {
  const events = context.eventsOfType('linux');
  const parts = [];
  if (events.some(event => event.deviceId === 'pc1' && event.command === 'ping' && event.success)) parts.push('PC1 ping: 응답 받음');
  if (events.some(event => event.deviceId === 'pc1' && event.command === 'curl' && event.result === 'refused')) parts.push('PC1 curl: (7) Connection refused');
  if (events.some(event => event.deviceId === 'web' && event.command === 'ss' && event.listen && !event.listening.includes(80))) parts.push('서버 ss -ltn: 22 만 LISTEN, 80 없음');
  if (events.some(event => event.deviceId === 'web' && event.command === 'ss' && event.listen && event.listening.includes(80))) parts.push('복구 후 ss -ltn: 0.0.0.0:80 LISTEN');
  if (events.some(event => event.deviceId === 'pc1' && event.command === 'curl' && event.result === 'ok')) parts.push('복구 후 PC1 curl: HTML 받음');
  return parts.join(' / ') || '(아직 확인한 출력이 없습니다)';
};

const LINUX_WEB_LAB = {
  id: 'linux-web',
  number: null,
  free: true,
  linux: true,
  start: 'linux-office:web',
  group: '리눅스 터미널 실습실',
  title: '리눅스 3: ping 은 되는데 웹페이지가 안 열려요',
  goal: '클라이언트에서 ping 과 curl 결과를 비교하고, 웹 서버 터미널에서 ss -ltn 으로 80번 포트가 LISTEN 인지 확인합니다. 웹 서비스를 켠 뒤 curl 로 복구를 확인합니다.',
  situation: '직원: "www.example.com(198.51.100.20)이 안 열려요. ping 은 잘 가요." PC1 과 외부 웹 서버(WEB)는 둘 다 리눅스입니다.',
  terms: LINUX_TERMS,
  steps: [
    {
      id: 'ping',
      instruction: '클라이언트 PC1 터미널에서 웹 서버로 ping 을 보내세요.',
      command: linuxGuide('ping -c 3 198.51.100.20', '서버까지 IP 통신이 되는지 봅니다.', pcWhere, '응답 줄이 나오고 0% packet loss 이면 네트워크 경로는 정상입니다.'),
      check: pingWebCheck,
      hints: ['ping -c 횟수 주소', 'ping -c 3 198.51.100.20'],
      answer: 'ping -c 3 198.51.100.20',
      explanation: 'ping 은 성공합니다. 그러니 문제는 경로가 아니라 그 위(웹 서비스)일 수 있습니다.',
    },
    {
      id: 'curl-fail',
      instruction: '같은 PC1 터미널에서 웹 페이지를 요청하세요.',
      command: linuxGuide('curl http://198.51.100.20', '웹 서버에 HTTP 요청을 보내고 받은 내용을 출력합니다. 브라우저 없이 웹 접속을 시험하는 명령입니다.', pcWhere, 'HTML 이 나오면 성공. curl: (7) ... Connection refused 는 서버가 그 포트로 오는 연결을 거절했다는 뜻입니다.'),
      check: context => curlResult(context, 'refused'),
      hints: ['curl 뒤에 http:// 로 시작하는 주소를 적습니다.', 'curl http://198.51.100.20'],
      answer: 'curl http://198.51.100.20',
      explanation: 'Connection refused: 요청은 서버까지 갔지만 80번 포트에서 기다리는 프로그램이 없어 거절됐습니다. timed out(응답 없음)과는 다른 증상입니다.',
    },
    {
      id: 'ss-closed',
      instruction: '이제 서버로 갑니다. 구성도 탭에서 <strong>외부 웹 서버(WEB)</strong> 를 눌러 서버 터미널을 열고, 연결을 기다리는 TCP 포트를 보세요.',
      command: linuxGuide('ss -ltn', '이 장비에서 연결을 기다리는(LISTEN) TCP 포트 목록을 보여 줍니다. -l 기다리는 것만, -t TCP 만, -n 포트를 숫자로.', webWhere, 'Local Address:Port 열. 0.0.0.0:22(원격 접속)는 있고 :80 은 없습니다.'),
      check: context => ssOnWeb(context, false),
      hints: ['터미널 창 제목이 "외부 웹 서버"이고 프롬프트가 admin@web 인지 확인하세요.', 'ss -ltn (옵션 순서는 ss -tln 도 같습니다)'],
      answer: 'ss -ltn',
      explanation: '80번이 LISTEN 목록에 없습니다. 클라이언트가 받은 Connection refused 와 서버 쪽 증거가 맞아떨어집니다.',
    },
    {
      id: 'start',
      instruction: '서버 화면에서 웹 서비스를 시작하세요. 실습 안내 탭의 장비 칸에서 외부 웹 서버의 "웹 서비스 켜기"를 누르거나, 서버 터미널에서 <code>sudo systemctl start nginx</code> 를 입력합니다.',
      command: linuxGuide('sudo systemctl start nginx', '웹 서비스(nginx)를 켭니다. 서비스를 켜고 끄려면 관리자 권한(sudo)이 필요합니다.', webWhere, '출력이 없으면 성공입니다. systemctl status nginx 로 active (running) 을 확인할 수 있습니다.'),
      check: context => context.webServiceRunning('web'),
      hints: ['서버 홈 폴더의 README.txt 에 서비스 이름이 적혀 있습니다. (cat README.txt)', '실습 안내 탭 "웹 서비스 켜기" 또는 sudo systemctl start nginx'],
      answer: '웹 서비스 켜기 (sudo systemctl start nginx)',
      explanation: '웹 서비스가 켜졌습니다. 이제 80번 포트에서 연결을 기다립니다.',
    },
    {
      id: 'ss-open',
      instruction: '서버 터미널에서 80번 포트가 LISTEN 으로 바뀌었는지 확인하세요.',
      command: linuxGuide('ss -ltn', '다시 LISTEN 포트를 봅니다.', webWhere, '0.0.0.0:80 줄이 새로 생겼습니다.'),
      check: context => ssOnWeb(context, true),
      hints: ['같은 명령을 다시 입력합니다. 위 화살표로 이전 명령을 불러올 수 있습니다.', 'ss -ltn'],
      answer: 'ss -ltn',
      explanation: '0.0.0.0:80 은 "모든 주소의 80번 포트로 오는 연결을 기다림"입니다.',
    },
    {
      id: 'curl-ok',
      instruction: '클라이언트 PC1 터미널로 돌아와 curl 을 다시 실행하세요.',
      command: linuxGuide('curl http://198.51.100.20', '복구를 처음 실패했던 명령으로 확인합니다.', pcWhere, '<html> 로 시작하는 HTML 내용과 페이지 제목.'),
      check: context => curlResult(context, 'ok'),
      hints: ['창 제목이 PC1 인지 확인하세요. 구성도 탭에서 PC1 을 누르면 PC1 터미널로 바뀝니다.', 'curl http://198.51.100.20'],
      answer: 'curl http://198.51.100.20',
      explanation: 'HTML 을 받았습니다. 클라이언트(curl), 서버(ss) 양쪽에서 확인해서 원인과 복구를 모두 증명했습니다.',
    },
  ],
  summary: 'ping 성공은 IP 경로가 정상이라는 뜻일 뿐, 웹 서비스까지 정상이라는 뜻은 아닙니다. 클라이언트의 Connection refused 와 서버의 ss -ltn (80 없음)이 같은 원인을 가리켰고, 서비스를 켠 뒤 같은 curl 로 복구를 확인했습니다.',
  reportLabels: { symptom: '증상', evidence: '증거 (명령과 출력)', cause: '원인', fix: '해결과 확인' },
  report: {
    symptom: 'ping 은 되는데 웹페이지가 열리지 않음',
    evidence: webEvidenceText,
    cause: '웹 서버에서 80번 포트를 기다리는 웹 서비스(nginx)가 꺼져 있었음',
    fix: '웹 서비스를 켜고 ss -ltn 으로 0.0.0.0:80 LISTEN, PC1 curl 로 HTML 응답 확인',
  },
  review: {
    start: 'linux-office:web-review',
    situation: '쇼핑몰 웹 서버(SHOP-WEB, 198.51.100.80) 페이지가 PC1 에서 열리지 않는다는 연락이 왔습니다. 목표: 클라이언트와 서버 양쪽에서 원인을 확인하고 고친 뒤, 클라이언트에서 복구를 증명하세요.',
    steps: [
      {
        id: 'r-symptom',
        instruction: 'PC1 에서 증상을 재현하세요. 네트워크 경로 문제인지, 웹 서비스 문제인지 가를 수 있는 두 가지 결과가 필요합니다.',
        command: linuxGuide('ping -c 3 198.51.100.80 그리고 curl http://198.51.100.80', '경로와 웹 서비스를 따로 시험합니다.', pcWhere, 'ping 성공, curl Connection refused'),
        check: context => pingWebCheck(context) && curlResult(context, 'refused'),
        hints: ['IP 통신(ping)과 웹 요청(curl)을 둘 다 해 봅니다.', 'ping -c 3 198.51.100.80, curl http://198.51.100.80'],
        answer: 'ping -c 3 198.51.100.80, curl http://198.51.100.80',
        explanation: '경로는 되고, 웹 연결은 거절됩니다.',
      },
      {
        id: 'r-server',
        instruction: '서버 쪽 증거를 확인하세요.',
        command: linuxGuide('ss -ltn', 'LISTEN 포트 보기', '구성도 탭에서 SHOP-WEB 을 눌러 연 터미널', ':80 이 없음'),
        check: context => ssOnWeb(context, false),
        hints: ['서버 터미널에서 연결을 기다리는 TCP 포트를 봅니다.', 'ss -ltn'],
        answer: 'ss -ltn',
        explanation: '80번이 LISTEN 이 아닙니다.',
      },
      {
        id: 'r-fix',
        instruction: '고치고, 클라이언트에서 복구를 증명하세요.',
        command: linuxGuide('sudo systemctl start nginx 다음 PC1 에서 curl http://198.51.100.80', '서비스 시작 후 재확인', webWhere, 'HTML 응답'),
        check: context => context.webServiceRunning('web') && curlResult(context, 'ok'),
        hints: ['서버의 웹 서비스를 켭니다.', '그다음 PC1 에서 curl 을 다시 실행합니다.'],
        answer: '웹 서비스 켜기 → PC1 curl',
        explanation: '복구됐습니다.',
      },
    ],
    summary: '서버 이름과 주소가 달라도 순서는 같습니다: ping 과 curl 로 증상 나누기 → 서버 ss -ltn 으로 증거 → 서비스 시작 → 같은 curl 로 확인.',
    report: {
      symptom: 'SHOP-WEB 페이지가 열리지 않음',
      evidence: webEvidenceText,
      cause: 'SHOP-WEB 의 웹 서비스(nginx)가 꺼져 80번 포트가 LISTEN 이 아니었음',
      fix: '웹 서비스를 켜고 PC1 curl 로 HTML 응답 확인',
    },
  },
};

LAB_DEFINITIONS.push(LINUX_FILES_LAB, LINUX_NET_LAB, LINUX_WEB_LAB);
