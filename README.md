# 🌌 행복한 서버 위키

링크만 있으면 누구나 문서를 만들고 수정하는 실시간 위키입니다. 외부 패키지가 없어서 `npm install`이 필요 없습니다.

## 실행
```
node server.js        # http://localhost:3000  (Node 18 이상)
```
- 문서/수정기록: `data/db.json`, 사진: `data/uploads/` (이 `data` 폴더만 백업하면 됩니다)
- 포트 변경: `PORT=8080 node server.js`, 저장 위치 변경: `DATA_DIR=/경로`

## 배포 (택 1)
- **Render / Railway / Fly.io**: 이 폴더를 올리고 Start Command를 `node server.js`로. `data` 폴더가 날아가지 않도록 **영구 디스크(Volume)** 를 `DATA_DIR`에 연결하세요.
- **Docker**: `docker build -t wiki . && docker run -d -p 80:3000 -v wikidata:/data wiki`
- **내 서버(VPS)**: `pm2 start server.js --name wiki` + nginx 리버스 프록시.
  nginx에는 실시간 동기화(SSE)를 위해 `proxy_buffering off;` 를 꼭 넣으세요. HTTPS는 Let's Encrypt 권장.

## 주의
로그인이 없어서 **링크를 아는 모두가 수정·삭제**할 수 있습니다(수정기록으로 복원 가능). 공개 인터넷에 올릴 땐 도메인을 비공개로 쓰거나 nginx Basic Auth 등을 앞에 두세요.

## 업데이트할 때
코드 파일(server.js, public 폴더)만 덮어쓰고 **data 폴더는 그대로 두세요.** 문서와 사진이 data 폴더에 있습니다. 가끔 data 폴더를 통째로 복사해 백업해 두면 안전해요.

## 관리자 승인 방식
- 서버를 켤 때 콘솔에 **관리자 비밀번호**가 출력돼요. 직접 정하려면 `ADMIN_PASSWORD=원하는비번 node server.js` (PowerShell: `$env:ADMIN_PASSWORD="원하는비번"; node server.js`).
- 화면 위쪽 **🔑 관리자**에서 비밀번호로 로그인하면 내 수정은 바로 반영되고, 다른 사람의 문서 생성·수정·삭제·이름 변경은 **🔔 알림**으로 도착해요. 허가해야 반영됩니다.
- `data/db.json`에는 관리자 비밀번호와 로그인 정보가 들어 있으니 이 파일은 남에게 공유하지 마세요.

## Render 무료 (Upstash 없이)
환경변수는 `ADMIN_PASSWORD` 하나만 설정하면 됩니다. 문서와 사진은 서버 파일(data 폴더)에 저장됩니다.
**주의:** Render 무료 플랜은 디스크가 없어서, 서버가 잠들었다 깨어나거나 재배포·재시작되면 문서와 사진이 초기화됩니다. 영구 보관하려면 유료 플랜 + Disk(`DATA_DIR`을 Disk 경로로 설정), 또는 `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` 설정(무료 Redis 저장)을 사용하세요.

## 실시간 백업 (GitHub 비공개 저장소)
환경변수 `BACKUP_REPO`(예: `내아이디/happy-wiki-data`)와 `BACKUP_TOKEN`(해당 저장소 Contents 읽기/쓰기 권한 토큰)을 넣으면,
문서가 바뀔 때마다 몇 초 안에 그 저장소에 자동 백업하고, 서버가 초기화된 뒤 켜질 때 자동으로 복원합니다. 사진은 처음 열릴 때 복원됩니다.
백업 저장소는 반드시 **Private** 로 만들고, 위키 코드 저장소와는 **다른 저장소**를 쓰세요(같은 저장소에 쓰면 재배포가 반복됩니다).
