/* Display language. The engine emits Korean labels as stable identifiers; this module maps them to English. */

const LANGUAGE_COOKIE = "thinq-language";
let locale = "ko";
const listeners = new Set();

export function currentLanguage() {
  return locale;
}

export function isEnglish() {
  return locale === "en";
}

/** Pick the Korean or English variant for the current language. */
export function localize(ko, en) {
  return locale === "en" ? en : ko;
}

export function readStoredLanguage() {
  try {
    const preference = /(?:^|;\s*)thinq-language=(en|ko)(?:;|$)/.exec(document.cookie)?.[1];
    if (preference) return preference;
    const previous = localStorage.getItem("thinq-display-language");
    if (previous === "en" || previous === "ko") return previous;
  } catch {
    // Use the default when browser storage is unavailable.
  }
  return "ko";
}

export function setLanguage(language) {
  const next = language === "en" ? "en" : "ko";
  if (next === locale) return false;
  locale = next;
  try {
    document.cookie = LANGUAGE_COOKIE + "=" + next + "; Path=/; Max-Age=31536000; SameSite=Lax";
    localStorage.setItem("thinq-display-language", next);
  } catch {
    // The locale still applies for this tab.
  }
  for (const listener of listeners) listener(next);
  return true;
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const uiLocale = () => (locale === "en" ? "en-US" : "ko-KR");

const englishLabels = new Map([
  ["ThinQ ON 로그 분석", "ThinQ ON Log Analysis"],
  ["분석 화면 바로가기", "Skip to analysis"],
  ["스마트홈 허브 로그 분석 도구", "Smart home hub log analysis tool"],
  ["기기 식별 정보", "Device identifiers"],
  ["증거 소스", "Evidence sources"],
  ["워크스테이션", "Workstation"],
  ["케이스", "Case"],
  ["조사관", "Examiner"],
  ["케이스 이름", "Case name"],
  ["이름 · 소속", "Name · organization"],
  ["모델", "Model"],
  ["허브 MAC", "Hub MAC"],
  ["파일 수정", "File modified"],
  ["파일", "Files"],
  ["시간 기준", "Time basis"],
  ["조사관 입력", "Examiner input"],
  ["증거 가져오기", "Import evidence"],
  ["기기 레지스트리", "Device registry"],
  ["시간 해석", "Time interpretation"],
  ["북마크", "Bookmarks"],
  ["북마크 +", "Bookmark +"],
  ["입력", "Enter"],
  ["증거물 정보", "Evidence information"],
  ["증거 소스와 기기", "Evidence sources and devices"],
  ["ThinQ ON 로그 분석 · 워크스테이션", "ThinQ ON Log Analysis · Workstation"],
  ["선택한 기록을 북마크에 추가", "Bookmark the selected record"],
  ["표시 중인 표를 CSV로 저장", "Save the visible table as CSV"],
  ["샘플 불러오기", "Load sample"],
  ["로그 추가", "Add logs"],
  ["취소", "Cancel"],
  ["분석 자료와 시간 설정", "Sources and time settings"],
  ["로그 가져오기", "Import logs"],
  ["로그를 여기에 놓거나 선택하세요", "Drop logs here or choose files"],
  ["파일 선택", "Choose files"],
  ["폴더 선택", "Choose folder"],
  ["텍스트 로그, 회전 로그, JSONL, gzip, Homey 기기 DB", "Text logs, rotated logs, JSONL, gzip, Homey device DB"],
  ["텍스트 로그, 회전 로그, JSONL, gzip", "Text logs, rotated logs, JSONL, and gzip"],
  ["CPCd 내부 UTC 시각", "CPCd embedded UTC timestamp"],
  ["NetworkManager 내부 Unix 시각", "NetworkManager embedded Unix timestamp"],
  ["플레이어 내부 Unix 시각", "Player embedded Unix timestamp"],
  ["Matter 내부 Unix 시각", "Matter internal Unix timestamp"],
  ["Homey 상태 스냅샷 UTC 시각", "Homey state snapshot UTC timestamp"],
  ["로그 분석에서 제외한 부가 자료입니다.", "Supplementary artifact excluded from log analysis."],
  ["RRD 시계열 파일입니다.", "This is an RRD time-series file."],
  ["블루투스 상태 스냅샷", "Bluetooth status snapshot"],
  ["미디어 플레이어 상태", "Media player status"],
  ["TTS 플레이어 상태", "TTS player status"],
  ["CPC 내부 소켓 연결", "CPC internal socket"],
  ["CPC 보조 프로세서 연결", "CPC co-processor connection"],
  ["CPC 버전 및 초기 설정", "CPC version and setup"],
  ["Homey Zigbee 생존 상태", "Homey Zigbee liveness"],
  ["허브 자원 상태 보고", "Hub resource status"],
  ["Homey 오류 및 스택", "Homey error and stack"],
  ["커널 Wi-Fi 검색", "Kernel Wi-Fi scan"],
  ["커널 부팅 기록", "Kernel boot log"],
  ["커널 USB 장치 기록", "Kernel USB device log"],
  ["시스템 DHCP 상태", "System DHCP status"],
  ["시스템 서비스 작업", "System service task"],
  ["시스템 네트워크 점검", "System network check"],
  ["Thread 데이터 폴링", "Thread data polling"],
  ["Zigbee 프레임 수신", "Zigbee frame receipt"],
  ["Matter 속성 보고 원문", "Matter attribute report source"],
  ["CLIP 음성 처리 진단", "CLIP voice processing diagnostic"],
  ["Matter 속성 보고", "Matter attribute report"],
  ["Matter 엔드포인트", "Matter endpoint"],
  ["Matter 클러스터", "Matter cluster"],
  ["Matter 속성", "Matter attribute"],
  ["Matter 교환 ID", "Matter exchange ID"],
  ["Matter 구독 ID", "Matter subscription ID"],
  ["Matter 데이터 버전", "Matter data version"],
  ["Matter 데이터 원문 값", "Raw Matter data value"],
  ["같은 처리 흐름의 Matter 교환 ID", "Matter exchange ID in the same processing sequence"],
  ["동일 Matter 속성 경로 처리", "Processing of the same Matter attribute path"],
  ["도어 센서 Matter 상태 보고", "Door sensor Matter state report"],
  ["Homey 기기 ID", "Homey device ID"],
  ["동일 상태값의 Homey 도어 센서 콜백", "Homey door sensor callback with the same state"],
  ["도어 센서 Matter 속성 보고", "Door sensor Matter attribute report"],
  ["도어 센서 관련 Matter 속성 보고", "Matter attribute report associated with a door sensor"],
  ["동일 세션·구독의 도어 센서 콜백 대조", "Door sensor callback matched through the same Matter session and subscription"],
  ["동일 구독의 도어 센서 콜백 대조", "Door sensor association from callbacks in the same subscription"],
  ["Matter 보안 세션 노드 ID", "Matter secure session node ID"],
  ["Matter 로컬 세션 ID", "Matter local session ID"],
  ["Matter 보안 세션 노드·LSID 원문", "Matter secure session node and LSID source"],
  ["같은 Matter 노드 세션 연결", "Session connection for the same Matter node"],
  ["구독 요청의 Boolean State 경로", "Boolean State path in the subscription request"],
  ["Matter ReadClient 구독 시작", "Matter ReadClient subscription start"],
  ["구독의 최초 Matter 속성 보고", "Initial Matter attribute report for the subscription"],
  ["최초 보고의 Matter 구독 ID", "Matter subscription ID in the initial report"],
  ["동일 ReadClient 구독 응답 대기", "Subscription response pending for the same ReadClient"],
  ["Matter 구독 응답 원문", "Matter subscription response"],
  ["구독 응답의 동일 Matter 구독 ID", "Matching Matter subscription ID in the response"],
  ["동일 ReadClient 구독 수립", "Subscription established for the same ReadClient"],
  ["Matter 구독 ID 등록 결과", "Matter subscription ID registration"],
  ["최초 보고의 Matter 교환 ID", "Matter exchange ID for the initial report"],
  ["구독 응답의 동일 Matter 교환 ID", "Matching Matter exchange ID in the subscription response"],
  ["동일 구독에서 보고된 도어 상태값", "Door state reported under the same subscription"],
  ["배터리 잔량 (BatPercentRemaining)", "Remaining battery (BatPercentRemaining)"],
  ["Thread 데이터 폴링 수신", "Thread data poll receipt"],
  ["Thread 단축 주소", "Thread short address"],
  ["데이터 폴링 원문", "Data poll source log"],
  ["같은 분의 데이터 폴링 원문", "Data poll source from the same minute"],
  ["이 분의 마지막 데이터 폴링 원문", "Last data poll source in this minute"],
  ["같은 분의 폴링 건수", "Polls in the same minute"],
  ["대기 메시지 수", "Queued message counts"],
  ["UDP 체크섬", "UDP checksum"],
  ["무선 출발 주소", "Radio source address"],
  ["무선 목적 주소", "Radio destination address"],
  ["무선 보안 표시", "Radio security flag"],
  ["무선 우선순위", "Radio priority"],
  ["무선 인터페이스", "Radio interface"],
  ["제조사 ID", "Manufacturer ID"],
  ["ZCL 프레임 제어", "ZCL frame control"],
  ["ZCL 시퀀스", "ZCL sequence"],
  ["ZCL 명령 식별자", "ZCL command identifier"],
  ["ZCL 페이로드 바이트", "ZCL payload bytes"],
  ["RX 로그 엔드포인트", "RX log endpoint"],
  ["Zigbee 명령 송신 기록", "Zigbee command send log"],
  ["Zigbee 명령 송신 시도", "Zigbee command send attempt"],
  ["Zigbee 명령", "Zigbee command"],
  ["목적지 엔드포인트", "Destination endpoint"],
  ["게이트웨이 상태 코드", "Gateway status code"],
  ["커널 헤더 시각 불연속", "Kernel header timestamp discontinuity"],
  ["기본 시간 해석", "Default time settings"],
  ["누락 연도", "Missing year"],
  ["연도가 없는 로그의 기본 연도", "Default year for logs without a year"],
  ["누락 시간대", "Missing time zone"],
  ["시간대가 없는 로그의 기본 시간대", "Default time zone for logs without one"],
  ["한국 (+09:00)", "Korea (+09:00)"],
  ["자동", "Auto"],
  ["자동 연도는 파일 수정 시점을 참고합니다. 명시된 시각을 우선하고 결과는 한국 시간(KST)으로 표시합니다.", "Automatic year selection uses the file modification date. Explicit timestamps take precedence. Results use Korea Standard Time (KST)."],
  ["수집 기준보다 뒤인 외부 시각", "Outer timestamp later than the capture reference"],
  ["재부팅·시계 보정 전 외부 시각", "Outer timestamp before reboot clock correction"],
  ["분석 파일", "Source files"],
  ["비우기", "Clear"],
  ["스마트홈 로그 분석", "Smart home log analysis"],
  ["분석 화면", "Analysis views"],
  ["실행 기록", "Executions"],
  ["제어 타임라인", "Control Timeline"],
  ["기기별 통신 기록", "Device Communications"],
  ["허브 음성기록", "Hub Voice Logs"],
  ["현장 시뮬레이션", "Scene Simulation"],
  ["원본 로그 탐색", "Raw Logs"],
  ["표시 언어", "Display language"],
  ["공통 분석 날짜", "Shared analysis dates"],
  ["분석 날짜", "Analysis dates"],
  ["전체 날짜", "All dates"],
  ["기록이 있는 이전 달", "Previous month with records"],
  ["달력 연월", "Calendar month and year"],
  ["기록이 있는 다음 달", "Next month with records"],
  ["일", "Sun"], ["월", "Mon"], ["화", "Tue"], ["수", "Wed"], ["목", "Thu"], ["금", "Fri"], ["토", "Sat"],
  ["달력 날짜 선택", "Select calendar dates"],
  ["기록 있음", "Records available"],
  ["적용", "Apply"],
  ["실행 기록 필터", "Execution filters"],
  ["기기 제어 기록", "Device control records"],
  ["기기", "Device"],
  ["모든 기기", "All devices"],
  ["제어 방식", "Control method"],
  ["모든 방식", "All methods"],
  ["실행 기록과 근거 로그", "Executions and evidence"],
  ["실행 기록 목록", "Execution records"],
  ["최신 기록 쪽", "Newer records"],
  ["이전 기록 쪽", "Older records"],
  ["선택한 실행 기록의 근거", "Evidence for the selected execution"],
  ["실행 기록 기반 제어 타임라인", "Control timeline based on execution records"],
  ["기기 제어 흐름", "Device control activity"],
  ["이전 제어 기록 더 보기", "Show older control records"],
  ["허브에 기록된 인식 문장과 응답, 음성 재생 기록을 날짜별로 확인합니다.", "Review recognized speech, hub responses, and audio playback records by date."],
  ["음성기록 검색", "Search voice logs"],
  ["문장, 곡명, 파일명 검색", "Search phrases, track titles, or file names"],
  ["음성기록 유형", "Voice log type"],
  ["음성 명령", "Voice Commands"],
  ["음성 재생", "Audio Playback"],
  ["날짜", "Date"],
  ["날짜 선택", "Select dates"],
  ["음성기록이 있는 이전 달", "Previous month with voice records"],
  ["음성기록 달력 연월", "Voice log calendar month and year"],
  ["음성기록이 있는 다음 달", "Next month with voice records"],
  ["음성기록 날짜 선택", "Select voice log dates"],
  ["기록 더 보기", "Show more records"],
  ["조사관 가설 배치", "Investigator's proposed layout"],
  ["배치 예시 1", "Example Layout 1"],
  ["배치 선택", "Choose layout"],
  ["저장된 배치", "Saved layouts"],
  ["새 배치", "New layout"],
  ["이름 변경", "Rename"],
  ["배치 삭제", "Delete layout"],
  ["현장 배치에 분석 로그를 겹쳐, 기기 간 통신과 제어 과정을 확인합니다.", "Overlay analyzed logs on the scene layout to review device communications and control."],
  ["되돌리기", "Undo"],
  ["배치 비우기", "Clear layout"],
  ["배치 저장", "Save layout"],
  ["JSON 내보내기", "Export JSON"],
  ["JSON 불러오기", "Import JSON"],
  ["현장 배치 불러오기", "Import scene layout"],
  ["배치 편집", "Edit layout"],
  ["시뮬레이션 시작", "Start simulation"],
  ["배치 이름", "Layout name"],
  ["확인", "Confirm"],
  ["배치할 항목", "Layout items"],
  ["방", "Room"],
  ["방 추가하기", "Add room"],
  ["거실", "Living room"], ["주방", "Kitchen"], ["현관", "Entryway"], ["침실", "Bedroom"],
  ["서재", "Study"], ["욕실", "Bathroom"], ["복도", "Hallway"],
  ["스마트홈 기기", "Smart home devices"],
  ["휴대폰", "Phone"], ["냉장고", "Refrigerator"], ["홈카메라", "Home camera"],
  ["문열림 센서", "Door sensor"], ["진동 센서", "Vibration sensor"],
  ["인물", "People"],
  ["용의자", "Suspect"], ["목격자", "Eyewitness"], ["참고인", "Person with information"],
  ["증인", "Witness"], ["피해자", "Victim"], ["기타", "Other"],
  ["가구와 현장 구조", "Furniture and fixtures"],
  ["소파", "Sofa"], ["식탁", "Dining table"], ["침대", "Bed"], ["책상", "Desk"],
  ["의자", "Chair"], ["수납장", "Cabinet"], ["출입문", "Door"],
  ["현장 도면", "Scene floor plan"],
  ["항목을 추가한 뒤 도면에서 끌어 옮기세요.", "Add items, then drag them into position on the floor plan."],
  ["로그 재생", "Log replay"],
  ["기록 유형", "Record type"],
  ["전체 기록", "All records"],
  ["실행 근거", "Execution evidence"],
  ["직접 관측", "Direct observations"],
  ["통신 근거", "Communication evidence"],
  ["송수신 확인", "Known direction"],
  ["재생 속도", "Playback speed"],
  ["긴 로그 간격을 줄여 재생합니다", "Compresses long gaps between records"],
  ["이전 로그", "Previous log"],
  ["다음 로그", "Next log"],
  ["재생 위치", "Playback position"],
  ["시간순 로그", "Chronological logs"],
  ["현장 도면 보기", "View scene floor plan"],
  ["현장 배치 도면", "Scene layout plan"],
  ["송신", "Sender"], ["수신", "Receiver"], ["로그 출처", "Log source"],
  ["제어 대상", "Control target"], ["관측 기기", "Observed device"],
  ["현장 시뮬레이션 근거와 배치", "Scene simulation evidence and layout"],
  ["선택 항목", "Selected item"],
  ["도면에서 항목을 선택하면 이름과 배치를 편집할 수 있습니다.", "Select an item on the floor plan to edit its name and placement."],
  ["이름", "Name"], ["인물 역할", "Role"], ["역할 직접 입력", "Enter a role"],
  ["로그의 기기 식별자", "Device identifier in logs"],
  ["같은 종류의 기기 구분", "Distinguish devices of the same type"],
  ["가로", "Width"], ["세로", "Height"], ["90° 회전", "Rotate 90°"],
  ["항목 복제", "Duplicate item"],
  ["복제한 기기는 식별자가 일치할 때 로그와 연결됩니다.", "A duplicated device links to logs by an exact identifier match."],
  ["항목 삭제", "Remove item"],
  ["현재 로그 근거", "Current log evidence"],
  ["재생 대기", "Ready to play"],
  ["통신 방식", "Protocol"], ["모든 통신 방식", "All protocols"], ["모든 유형", "All types"],
  ["기기별 통신 요약", "Communication summary by device"],
  ["전체 통신 기록 보기", "View all communications"],
  ["통신 기록", "Communication records"],
  ["목록 접기", "Collapse list"],
  ["통신 기록 목록", "Communication records"],
  ["선택한 통신 기록의 근거", "Evidence for the selected communication"],
  ["이벤트 찾기", "Find events"], ["이벤트 찾기 방식", "Event search mode"],
  ["기록에서 선택", "Choose a record"], ["직접 검색", "Text search"],
  ["불러온 로그에서 이벤트 선택", "Select events from imported logs"],
  ["출처 파일", "Source file"], ["모든 분석 파일", "All source files"],
  ["발견된 이벤트 유형", "Detected event types"], ["발견된 유형", "Detected types"],
  ["실제 기록 선택", "Select a log record"], ["기록 선택 · 최신순", "Records · Newest first"],
  ["선택한 기준 기록", "Selected reference record"],
  ["타임라인 보기", "View timeline"], ["선택 해제", "Clear selection"],
  ["검색어 또는 요청 ID", "Search term or request ID"],
  ["예: 냉장고 온도, 도어 열림, 요청 ID", "Search phrases in the logs or enter a request ID"],
  ["찾기", "Search"], ["빠른 검색", "Quick search"], ["검색 지우기", "Clear search"],
  ["시간 범위", "Time window"],
  ["±5초", "±5 s"], ["±15초", "±15 s"], ["±30초", "±30 s"], ["±1분", "±1 min"],
  ["±90초", "±90 s"], ["±3분", "±3 min"], ["±5분", "±5 min"], ["±10분", "±10 min"],
  ["시간 인접 후보", "Nearby in time"],
  ["검색 팁", "Search tips"],
  ["따옴표는 그대로 이어진 문구를 찾습니다.", "Use quotation marks to find an exact phrase. Use"],
  ["처럼 대체 검색어를 입력할 수 있습니다.", "to search for either term."],
  ["기준 해제", "Clear reference"],
  ["기기별 보기", "Devices"],
  ["출처와 언급 기기로 좁혀 보기", "Filter by source and mentioned device"],
  ["전체", "All"],
  ["검색 결과 집계", "Search result counts"],
  ["선택 기록", "Selected record"], ["식별자 연결", "Linked by identifier"],
  ["타임라인", "Timeline"], ["CSV 저장", "Save CSV"], ["더 보기", "Show more"],
  ["ThinQ 허브", "ThinQ Hub"], ["기기 미지정", "Unspecified device"],
  ["검색 일치", "Search match"], ["검색어 일치", "Search term match"],
  ["검색어 조합 일치", "Search term combination match"], ["검색어 토큰 일치", "Search token match"],
  ["냉장실", "Refrigerator compartment"], ["냉동고", "Freezer"], ["냉동실", "Freezer compartment"],
  ["도어 센서", "Door sensor"], ["문센서", "Door sensor"], ["접촉 센서", "Contact sensor"],
  ["문 열림", "Door open"], ["문 닫힘", "Door closed"], ["도어 열림", "Door open"], ["도어 닫힘", "Door closed"],
  ["진동 감지", "Vibration detected"], ["진동센서", "Vibration sensor"],
  ["카메라", "Camera"], ["프라이버시 모드", "Privacy mode"],
  ["허브 음성", "Hub voice"], ["호출어", "Wake word"],
  ["휴대폰 앱", "Phone app"], ["스마트폰", "Smartphone"], ["ThinQ 앱", "ThinQ app"], ["모바일 앱", "Mobile app"],
  ["발화 인식", "Speech recognition"], ["응답문 기록", "Recorded response"], ["호출어 감지", "Wake word detected"],
  ["음성 재생 종료", "Audio playback ended"], ["도어 상태 기록", "Door status record"],
  ["닫힘 기록", "Door closure record"], ["열림 기록", "Door opening record"],
  ["온도 설정 기록", "Temperature setting record"], ["상태 보고", "State report"],
  ["자동화 실행", "Automation execution"], ["알림 기록", "Notification record"],
  ["허브 상태 점검", "Hub health check"], ["허브 응답", "Hub response"], ["허브 음성 재생", "Hub audio playback"],
  ["홈카메라 프라이버시 상태", "Home camera privacy state"], ["홈카메라 움직임 기록", "Home camera motion record"],
  ["허브 기기 상태 질의 기록", "Hub device status query record"],
  ["냉장고 온도 설정", "Refrigerator temperature setting"], ["진동 센서 기록", "Vibration sensor record"],
  ["도어 센서 상태", "Door sensor state"], ["냉장고 문 상태", "Refrigerator door state"],
  ["문 열림·닫힘 기록", "Door open and close records"], ["기기 등록·페어링", "Device registration and pairing"],
  ["기기 상태 보고", "Device state report"], ["허브 음성 명령", "Hub voice command"],
  ["블루투스 연결 상태", "Bluetooth connection state"], ["블루투스 미디어 재생", "Bluetooth media playback"],
  ["블루투스 로그", "Bluetooth log"], ["허브 음성 로그", "Hub voice log"],
  ["Matter 로그", "Matter log"], ["Thread 로그", "Thread log"], ["Zigbee 로그", "Zigbee log"],
  ["Matter·Thread·Zigbee 통합 로그", "Combined Matter, Thread, and Zigbee log"],
  ["MQTT 브로커 로그", "MQTT broker log"], ["Homey 프로세스 로그", "Homey process log"],
  ["Insights 상태 기록", "Insights state record"], ["휴대폰 앱 로그", "Phone app log"],
  ["펌웨어·장치 점검 로그", "Firmware and device health log"], ["커널 로그", "Kernel log"],
  ["시스템 로그", "System log"], ["앱 실행 로그", "App runtime log"],
  ["무선 프로세서 로그", "Radio processor log"], ["기타 로그", "Other logs"],
  ["앱 제어 요청", "App control request"], ["자동화 제어 요청", "Automation control request"],
  ["기기 제어 요청", "Device control request"],
  ["앱의 프라이버시 모드 제어 요청", "App request to change privacy mode"],
  ["같은 설정값의 LAN 발행 경로", "LAN publish route for the same setting"],
  ["LAN 제어 전송 대상", "LAN control destination"],
  ["동일 기기·설정값의 상태 보고", "State report for the same device and value"],
  ["앱 발행 성공 콜백", "App publish success callback"],
  ["홈카메라 프라이버시 모드", "Home camera privacy mode"],
  ["켜기", "Turn on"], ["끄기", "Turn off"],
  ["기기 상태 보고 기록", "Device state report recorded"], ["앱 발행 응답 기록", "App publish response recorded"],
  ["제어 요청 기록", "Control request recorded"],
  ["멜론 앱 음성 요청", "Melon app voice request"], ["멜론 음성 명령 처리기 실행", "Melon voice command handler ran"],
  ["멜론 앱 응답 기록", "Melon app response recorded"], ["멜론 검색 처리 기록", "Melon search processing record"],
  ["멜론 트랙 메타데이터 설정", "Melon track metadata set"],
  ["음성 요청 표시가 있는 트랙 변경", "Track change marked as voice-initiated"],
  ["같은 멜론 재생기의 재생 상태 보고", "Playback state report from the same Melon player"],
  ["멜론 음악 재생", "Melon music playback"], ["멜론 음성 명령", "Melon voice command"],
  ["멜론 재생 상태 보고 기록", "Melon playback state report recorded"],
  ["멜론 트랙 변경 기록", "Melon track change recorded"], ["멜론 제어 요청 기록", "Melon control request recorded"],
  ["음성 응답 종료 로그", "Voice response end log"], ["음성 제어 의도", "Voice control intent"],
  ["음성 인식문", "Recognized speech"], ["허브 응답 재생 로그", "Hub response playback log"],
  ["앱 알림 기록", "App notification record"], ["센서 감지 기록", "Sensor detection record"],
  ["허브 자동화 flowAction 요청", "Hub automation flowAction request"],
  ["자동화 기기 동작 요청", "Automation device action request"],
  ["자동화 동작 처리 요청", "Automation action processing request"],
  ["홈카메라 관련 자동화 처리 요청", "Camera-related automation handling request"],
  ["자동화 실행 로그", "Automation execution log"], ["기기 본체 조작 로그", "Physical device operation log"],
  ["기기 본체 조작", "Physical device operation"], ["기기 상태값 보고", "Device state value report"],
  ["제어 실패 응답", "Control failure response"], ["제어 처리 응답", "Control processing response"],
  ["제어 요청 로그", "Control request log"],
  ["같은 CLIP 프로세스의 인식문과 일치", "Matches recognized speech in the same CLIP process"],
  ["제어 실패 응답 기록", "Control failure response recorded"],
  ["제어 처리 응답 기록", "Control processing response recorded"],
  ["자동화 실행 기록", "Automation execution recorded"], ["허브 응답 기록", "Hub response recorded"],
  ["제어 의도 기록", "Control intent recorded"], ["제어 관련 기록", "Control-related record"],
  ["기기 식별 근거", "Device identification evidence"],
  ["허브 MQTT 브로커 수신 대기 주소", "Hub MQTT broker listening address"],
  ["허브 수신 대기 주소", "Hub listening address"],
  ["리스너 전송 방식", "Listener transport"], ["리스너 ID", "Listener ID"],
  ["허브 네트워크 주소 할당", "Hub network address assignment"],
  ["인터페이스", "Interface"], ["주소 유형", "Address type"],
  ["Matter 노드 주소 확인", "Matter node address identified"], ["전송", "Transport"],
  ["Matter 세션 대상 주소 갱신", "Matter session destination address updated"],
  ["Matter 보안 세션 수립", "Matter secure session established"],
  ["동일 노드와 세션 시작", "Session initiated with the same node"],
  ["Sigma1 송신", "Sigma1 sent"], ["Sigma2 수신", "Sigma2 received"], ["세션 수립 결과", "Session establishment result"],
  ["허브 클라우드 연결 시도", "Hub cloud connection attempt"], ["서비스 호스트", "Service host"],
  ["허브 Thread IPv6 UDP", "Hub Thread IPv6 UDP"], ["UDP 메시지 길이", "UDP message length"],
  ["IPv6 출발지", "IPv6 source"], ["IPv6 목적지", "IPv6 destination"],
  ["Zigbee ZCL 프레임 수신", "Zigbee ZCL frame received"], ["송신 노드 주소", "Sending node address"],
  ["출발 엔드포인트", "Source endpoint"], ["클러스터", "Cluster"], ["프레임 길이", "Frame length"],
  ["수신 신호", "Received signal"], ["Zigbee RX 프레임 원문", "Raw Zigbee RX frame"],
  ["같은 수신 프레임의 송신 노드와 클러스터", "Sender node and cluster for the same received frame"],
  ["Zigbee 기기 모델", "Zigbee device model"], ["Homey 마지막 관측 시각", "Homey last-seen timestamp"],
  ["Homey 마지막 관측 시각 대조", "Correlated with the Homey last-seen timestamp"],
  ["게이트웨이와 관측 시각 차이 (ms)", "Gateway and last-seen time difference (ms)"],
  ["Zigbee 기기 재가입 기록", "Zigbee device rejoin record"], ["Zigbee 기기 가입 기록", "Zigbee device join record"],
  ["짧은 노드 주소", "Short node address"], ["가입 상태", "Join state"],
  ["동일 EUI-64 가입 상태", "Join state for the same EUI-64"],
  ["동일 EUI-64의 Zigbee 기기 기록", "Zigbee device evidence with the same EUI-64"],
  ["동일 EUI-64의 Zigbee 수신 원문", "Zigbee reception with the same EUI-64"],
  ["동일 EUI-64의 Homey 기기 모델", "Homey device model linked to the same EUI-64"],
  ["로컬 기기와 서비스 주소 발견", "Local device and service address discovered"],
  ["서비스 유형", "Service type"], ["광고 호스트", "Advertised host"],
  ["mDNS 서비스 검색 응답", "mDNS service discovery response"],
  ["광고된 서비스 포트", "Advertised service port"], ["광고된 IP 주소", "Advertised IP address"],
  ["광고된 MAC 주소", "Advertised MAC address"],
  ["Matter 노드 ID와 Homey 기기 식별자 매핑", "Mapping between Matter node ID and Homey device identifier"],
  ["동일 Homey 기기의 도어 센서 기능", "Door sensor capability of the same Homey device"],
  ["앱에서 로컬 기기 발견", "Local device discovered by the app"],
  ["동일 기기 ID의 카메라 SDK 기록", "Camera SDK record with the same device ID"],
  ["앱 LAN 소켓 등록", "App LAN socket registration"], ["소켓 번호", "Socket number"],
  ["동일 IP에 대한 앱의 기기 발견 기록", "App device discovery record for the same IP"],
  ["홈카메라 RTC 주소 쌍 기록", "Home camera RTC address pair record"], ["RTC 추적 ID", "RTC trace ID"],
  ["동일 기기 ID와 IP의 발견 기록", "Discovery record for the same device ID and IP"],
  ["앱에서 LAN 제어 전송", "LAN control sent by the app"], ["프레임 유형", "Frame type"],
  ["프라이버시 모드 요청", "Privacy mode request"], ["프라이버시 모드 제어 요청", "Privacy mode control request"],
  ["동일 설정값의 LAN 발행", "LAN publish with the same setting"],
  ["홈카메라 LAN 상태 보고", "Home camera LAN state report"], ["프라이버시 모드 상태값", "Privacy mode state"],
  ["켜짐", "On"], ["꺼짐", "Off"],
  ["동일 기기 ID의 LAN 전송", "LAN send to the same device ID"],
  ["동일 값의 프라이버시 모드 요청", "Privacy mode request with the same value"],
  ["앱 HTTPS 연결 완료 기록", "App HTTPS connection completed"], ["HTTP 프로토콜", "HTTP protocol"],
  ["앱 MQTT 브로커 연결 성공", "App connected to MQTT broker"], ["브로커 호스트", "Broker host"],
  ["사용", "Enabled"], ["로그에 미표시", "Not shown in log"],
  ["상태 수신", "State received"], ["앱 로컬 상태 수신", "Local state received by the app"],
  ["채널", "Channel"], ["상태 대상", "State subject"], ["상태 대상 식별자", "State subject identifier"],
  ["메시지 ID", "Message ID"], ["앱 처리 결과", "App handling result"],
  ["미지원 (skip unsupported)", "Unsupported (skip unsupported)"],
  ["휴대폰 WebSocket 수신 프레임", "Phone WebSocket receive frame"],
  ["휴대폰 앱 로컬 상태 처리 로그", "Phone app local state processing log"],
  ["허브의 동일 메시지 ID·기기 ID·상태값 원문", "Hub record with the same message ID, device ID, and state"],
  ["허브의 동일 기기 상태 전달 호출", "Hub state forwarding call for the same device"],
  ["광고된 서비스 주소", "Advertised service address"], ["mDNS 응답 출발지", "mDNS response source"],
  ["할당된 주소", "Assigned address"], ["RTC 로컬 주소", "Local RTC address"], ["RTC 상대 주소", "Peer RTC address"],
  ["출발지", "Source"], ["목적지", "Destination"],
  ["멀티캐스트 출발지", "Multicast source"], ["멀티캐스트 목적지", "Multicast destination"],
  ["관찰된 주소", "Observed address"], ["MAC 주소", "MAC address"], ["Matter 노드 ID", "Matter node ID"],
  ["Zigbee 짧은 노드 주소", "Zigbee short node address"], ["mDNS 서비스 이름", "mDNS service name"],
  ["로그에 기록된 기기 ID", "Device ID recorded in log"],
  ["CLIP 세션 ID", "CLIP session ID"], ["요청 ID", "Request ID"], ["상관 ID", "Correlation ID"],
  ["트레이스 ID", "Trace ID"], ["세션 ID", "Session ID"], ["대화 ID", "Conversation ID"],
  ["상호작용 ID", "Interaction ID"], ["이벤트 ID", "Event ID"], ["명령 ID", "Command ID"],
  ["선택한 원본 기록", "Selected source record"], ["공통", "Shared"],
  ["다른 파일 · 시간 근접", "Other file · Close in time"], ["같은 파일 · 시간 근접", "Same file · Close in time"],
  ["상태", "Status"], ["센서", "Sensor"], ["음성", "Voice"], ["자동화", "Automation"],
  ["미디어", "Media"], ["시스템", "System"], ["로그", "Log"],
  ["바이너리 저널입니다. journalctl -o json 출력 파일을 선택하세요.", "Binary journal. Choose a file exported with journalctl -o json."],
  ["SQLite 데이터베이스입니다.", "This file is a SQLite database."],
  ["ZIP입니다. 압축을 푼 로그 파일을 선택하세요.", "ZIP archive. Choose the extracted log files."],
  ["텍스트 로그 형식이 아닙니다.", "Unsupported text log format."],
  ["TAR입니다. 압축을 푼 로그 파일을 선택하세요.", "TAR archive. Choose the extracted log files."],
  ["텍스트 타임스탬프를 읽을 수 없는 바이너리입니다.", "Binary file with no readable text timestamps."],
  ["이 브라우저는 gzip 해제를 지원하지 않습니다.", "This browser does not support gzip decompression."],
  ["일부 바이트가 디코딩 대체 문자(�)로 표시됩니다.", "Some bytes are displayed as the replacement character (�)."],
  ["지원하는 시간표기를 찾지 못했습니다.", "No supported timestamp format was found."],
  ["내용이 비어 있습니다.", "The file is empty."],
  ["파일을 읽을 수 없습니다.", "Unable to read the file."],
  ["연도는 1970~2200 범위로 입력하세요.", "Enter a year between 1970 and 2200."],
  ["연도 추정", "Inferred year"], ["시간대 추정", "Inferred time zone"],
  ["기기 미확인", "Unknown device"], ["방식 미확인", "Unknown method"],
  ["조명", "Light"], ["허브 스피커", "Hub speaker"], ["기기 직접 조작", "Physical controls"],
  ["기기 발견", "Device discovery"], ["연결", "Connection"], ["세션 수립", "Session established"],
  ["연결 시도", "Connection attempt"], ["소켓 등록", "Socket registration"],
  ["주소 쌍 기록", "Address pair recorded"], ["재가입", "Rejoin"], ["주소 할당", "Address assignment"],
  ["연결 종료", "Connection closed"], ["동일 내용", "Identical content"], ["기기 확인", "Device identified"],
  ["원본 기록", "source log entries"], ["음성기록", "voice records"], ["멜론", "Melon"],
  ["허브 Thread IPv6 UDP 송신", "Hub Thread IPv6 UDP send"], ["허브 Thread IPv6 UDP 수신", "Hub Thread IPv6 UDP receive"],
  ["냉장고 상태 수신", "Refrigerator state received"],
  // Hub voice feed
  ["음성 인식문 · ASR Result", "Transcribed utterance · ASR Result"],
  ["요청·응답 문구 · NLP", "Request and reply text · NLP"],
  ["요청 문구 · NLP userText", "Request text · NLP userText"],
  ["허브 응답 문구 · NLP TTS", "Hub reply text · NLP TTS"],
  ["요청 해석 · NLP", "Request interpretation · NLP"],
  ["CLIP에서 처리한 동일 응답 문구 · LG Text", "Matching CLIP reply text · LG Text"],
  ["CLIP의 TTS 수신 기록", "CLIP TTS receipt"],
  ["같은 경로의 합성음 WAV 생성", "Synthesized WAV created at the same path"],
  ["허브 TTS 재생 요청", "Hub TTS playback request"], ["허브 TTS 재생 완료 로그", "Hub TTS playback completion log"],
  ["멜론 음성 요청", "Melon voice request"], ["멜론 앱 음성 명령 처리 기록", "Melon app voice command record"],
  ["멜론 재생 상태", "Melon playback state"], ["플레이어 재생 상태 확인", "Player playback state confirmed"],
  ["재생 상태 보고", "Playback state report"], ["트랙 변경 기록", "Track change record"],
  ["앱 응답 기록", "App response record"], ["음성 요청 처리", "Voice request processing"],
  ["멜론 플레이어 재생 상태 원문", "Original Melon player playback state"],
  ["같은 멜론 기기의 재생 상태 보고", "Playback state report from the same Melon device"],
  ["같은 멜론 기기의 트랙 변경", "Track change on the same Melon device"],
  ["자동 다음 곡 처리 기록", "Automatic next-track record"],
  ["자동 다음 곡 처리와 재생 상태가 기록됐습니다.", "The automatic next track and playback state were recorded."],
  ["멜론 플레이어가 재생 상태로 바뀐 기록입니다.", "The Melon player entered the playing state."],
  // Scene replay
  ["도어 센서 문열림 감지", "Door sensor detected opening"],
  ["도어 센서 문열림 감지 해제", "Door sensor cleared opening detection"],
  ["센서 상태 관측", "Sensor state observed"], ["TTS 재생 요청", "TTS playback request"],
  ["제어 의도", "Control intent"], ["제어 요청", "Control request"], ["응답", "Response"],
  ["관련 기록", "Related record"], ["ThinQ ON 허브", "ThinQ ON hub"], ["ThinQ 앱 (휴대폰)", "ThinQ app (phone)"],
  ["미식별 로컬 연결 상대", "Unidentified local peer"], ["Matter 상대 노드", "Matter peer node"],
  ["Zigbee 송신 노드", "Zigbee sender node"], ["Zigbee 상대 노드", "Zigbee peer node"],
  ["Thread 멀티캐스트 주소", "Thread multicast address"],
  ["Thread 출발지", "Thread source"], ["Thread 목적지", "Thread destination"],
  ["제어 의도 · 허브 응답 문구", "Control intent · hub reply text"],
  ["실행·통신 공통 근거", "Shared by execution and communication records"],
  ["실행 기록 근거", "Execution evidence"], ["통신 기록 근거", "Communication evidence"],
  ["현재 원문", "Current source log line"],
  ["테이블", "Table"], ["문", "Door"],
]);

const prefixes = [
  ["멜론 · ", "Melon · "],
  ["음성 요청에서 인식된 아티스트 · ", "Artist recognized in the voice request · "],
  ["음성 요청에서 인식된 곡 · ", "Track recognized in the voice request · "],
  ["허브 TTS 재생 요청 · ", "Hub TTS playback request · "],
];

/** Translate a Korean engine/UI label for display. Returns the input unchanged in Korean mode or when unknown. */
export function uiLabel(value) {
  if (locale !== "en" || typeof value !== "string" || !value) return value;
  if (englishLabels.has(value)) return englishLabels.get(value);
  for (const [korean, english] of prefixes) {
    if (value.startsWith(korean)) return english + value.slice(korean.length);
  }
  const ignored = /^(\S+)줄 제외$/.exec(value);
  if (ignored) return ignored[1] + " lines skipped";
  const duplicate = /^동일 내용 · (.*)과 함께 표시$/.exec(value);
  if (duplicate) return "Identical content · grouped with " + duplicate[1];
  if (value.includes(" · ")) return value.split(" · ").map(uiLabel).join(" · ");
  const deviceMode = /^(홈카메라 프라이버시 모드) (켜기|끄기)$/.exec(value);
  if (deviceMode) return uiLabel(deviceMode[1]) + " · " + uiLabel(deviceMode[2]);
  const matterNode = /^Matter 노드 ID \(Fabric (.*)$/.exec(value);
  if (matterNode) return "Matter node ID (Fabric " + matterNode[1];
  const fabric = /^Fabric Index$/.exec(value);
  if (fabric) return value;
  return value;
}

export const hasLabel = value => englishLabels.has(value);

/** Translate "연도 2026 · 시간대 UTC+00:00 가정" style assumptions. */
export function displayTimeAssumption(value) {
  const components = value.replace(/ 가정$/, "").split(" · ");
  const english = components.map(component => component.replace(/^연도 /, "year ").replace(/^시간대 /, "time zone ")).join(" · ");
  return localize(value, "Assumed " + english);
}

export function displayMatchReason(reason) {
  if (typeof reason === "string" && reason.startsWith("공통 ")) {
    return localize(reason, "Shared " + reason.slice(3).split(" · ").map(uiLabel).join(" · "));
  }
  return uiLabel(reason);
}

/**
 * Scan static DOM text and selected attributes once, then re-apply translations on language change.
 * Elements inside `[data-locale]`, `code`, `script`, `style` are skipped.
 */
export function bindStaticLabels(root) {
  const appliers = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let text; (text = walker.nextNode());) {
    if (text.parentElement.closest("script, style, code, [data-locale], [data-no-i18n]")) continue;
    const match = /^(\s*)(\S[\s\S]*?)(\s*)$/.exec(text.nodeValue);
    if (!match || !englishLabels.has(match[2])) continue;
    const [, before, label, after] = match;
    appliers.push(() => { text.nodeValue = before + uiLabel(label) + after; });
  }
  for (const element of root.querySelectorAll("[aria-label], [placeholder], [title]")) {
    for (const attr of ["aria-label", "placeholder", "title"]) {
      const label = element.getAttribute(attr);
      if (label && englishLabels.has(label)) appliers.push(() => element.setAttribute(attr, uiLabel(label)));
    }
  }
  const apply = () => {
    document.documentElement.lang = locale;
    for (const applier of appliers) applier();
  };
  apply();
  onLanguageChange(apply);
}
