/* Built-in synthetic sample (no captured data). Replaced when real logs are selected. */
export const SAMPLE_SOURCES = [
  {name: "clip.log.1", path: "샘플/음성/clip.log.1", text: [
    '[Nov 12 10:32:01.074] clip.bin[408]: ASR Result: 냉장고 온도 1도 내려 줘 requestId=req-demo-fridge-01',
    '[Nov 12 10:32:01.630] clip.bin[408]: nlp: {"info":{"userText":"냉장고 온도 1도 내려 줘","tts":"네, 알겠어요.","intent":"GAI_DEVICE_CONTROL"},"requestId":"req-demo-fridge-01"}',
    '[Nov 12 10:32:01.700] clip.bin[408]:  [VrAsrProcess::process_nlp_data(3314)] [NLP] LG Text: 네, 알겠어요.',
    '[Nov 12 10:32:01.800] clip.bin[408]:  [VrStateManager::system_time_print(1903)] [NONE] 2026-11-12 10:32:01.800 [received TTS]',
    '[Nov 12 10:32:01.900] clip.bin[408]:  [VrAsrProcess::create_new_tts_mp3_file_and_play(474)] [TTS] Created WAV: /lg_rw/tts/LG_TTS_56.wav, pcm size: 56456',
    '[Nov 12 10:32:02.000] clip.bin[408]:  [VrStateManager::vr_send_play_audio_2_audio_service(2315)] cmd: play, info: TTS, type: wav, path: /lg_rw/tts/LG_TTS_56.wav',
    '[Nov 12 10:32:04.821] clip.bin[408]: TTS playback completed requestId=req-demo-fridge-01',
    '[Nov 12 10:34:56.311] clip.bin[408]: ASR Result: 조명 켜 줘 requestId=req-demo-light-02',
    '[Nov 12 11:11:03.521] clip.bin[408]: ASR Result: 냉장실 온도 1도 올려 줘',
    '[Nov 12 11:11:03.885] clip.bin[408]: nlp: {"info":{"userText":"냉장실 온도 1도 올려 줘","tts":"네, 알겠어요.","intent":"GAI_DEVICE_CONTROL"}}'
  ].join("\n")},
  {name: "homey-pro.log", path: "샘플/자동화/homey-pro.log", text: [
    '[Nov 12 10:31:57.096] homey[905]: Health check completed',
    '[Nov 12 10:32:02.012] homey[905]: Handler received target temperature action requestId=req-demo-fridge-01',
    '[Nov 12 10:34:56.728] homey[905]: Light handler completed requestId=req-demo-light-02',
    '[Nov 12 10:42:11.701] homey[905]: Automation triggered requestId=req-demo-door-03',
    '[Nov 12 10:47:31.402] homey[905]: Routine triggered requestId=req-demo-vibration-04',
    '[Nov 12 11:17:44.219] homey[905]: Automation action control request 홈카메라 알림 켜기 requestId=req-demo-camera-routine-07'
  ].join("\n")},
  {name: "matter.log", path: "샘플/기기/matter.log", text: [
    '[Nov 12 10:32:02.377] matter[882]: Setpoint change acknowledged requestId=req-demo-fridge-01',
    '[Nov 12 10:32:05.290] matter[882]: Endpoint state report; setpoint=3.0 C',
    '[Nov 12 10:35:01.538] matter[882]: Light endpoint reports on',
    '[Nov 12 10:42:11.639] matter[882]: 도어 센서 열림 · alarm_contact=true requestId=req-demo-door-03',
    '[Nov 12 10:47:31.204] matter[882]: 진동 감지 · alarm_vibration=true requestId=req-demo-vibration-04',
    '[Nov 12 10:52:40.442] matter[882]: 홈카메라 움직임 감지 requestId=req-demo-camera-05',
    '[Nov 12 11:06:20.321] matter[882]: 홈카메라 control response status=success requestId=req-demo-camera-app-06',
    '[Nov 12 11:06:20.591] matter[882]: 홈카메라 endpoint state report; privacy mode state=on requestId=req-demo-camera-app-06'
  ].join("\n")},
  {name: "system.log", path: "샘플/시스템/system.log", text: [
    '[Nov 12 10:32:03.461] systemd[1]: Completed scheduled diagnostic poll',
    '[Nov 12 10:40:04.300] systemd[1]: Service idle'
  ].join("\n")},
  {name: "phone-app.log", path: "샘플/휴대폰/phone-app.log", text: [
    '2026-11-12T10:42:12.028Z com.lgeha.nuts: 휴대폰 앱에 도어 센서 알림 수신 requestId=req-demo-door-03',
    '2026-11-12T10:52:41.076Z com.lgeha.nuts: 휴대폰 앱에 홈카메라 알림 수신 requestId=req-demo-camera-05',
    '2026-11-12T11:06:20.121Z com.lgeha.nuts: ThinQ 앱 제어 요청 홈카메라 프라이버시 모드 켜기 requestId=req-demo-camera-app-06'
  ].join("\n")},
  {name: "clip.log.2", path: "샘플/허브/clip.log.2", text: [
    "[Nov 12 11:18:04.025] clip.bin[408]:  192.0.2.20:5353 : answer _lghub._tcp.local. PTR Refrigerator_Demo._lghub._tcp.local. rclass 0x1 ttl 10 length 20",
    "[Nov 12 11:18:04.025] clip.bin[408]:  192.0.2.20:5353 : additional Refrigerator_Demo._lghub._tcp.local. SRV Refrigerator_Demo.local. priority 0 weight 0 port 443",
    "[Nov 12 11:18:04.025] clip.bin[408]:  192.0.2.20:5353 : additional Refrigerator_Demo.local. A 192.0.2.20",
    "[Nov 12 11:18:04.025] clip.bin[408]:  192.0.2.20:5353 : additional Refrigerator_Demo._lghub._tcp.local. TXT mac = 020000000020"
  ].join("\n")},
  {name: "system.log.1", path: "샘플/허브/system.log.1", text:
    "[Nov 12 11:16:00.420] NetworkManager[275]: dhcp4 (wlan0): state changed new lease, address=192.0.2.10"},
  {name: "matter.log.1", path: "샘플/허브/matter.log.1", text: [
    "[Nov 12 11:18:20.100] homey-matter[713]: [1794482300.100000][713:715] CHIP:DIS: OperationalSessionSetup[1:0000000000001234]: Updating device address to UDP:[fd00:1234::42]:5540 while in state 2",
    "[Nov 12 11:18:20.101] homey-matter[713]: [1794482300.101000][713:715] CHIP:SC: Initiating session on local FabricIndex 1 from 0x1230 -> 0x1234",
    "[Nov 12 11:18:20.104] homey-matter[713]: [1794482300.104000][713:715] CHIP:SC: Sent Sigma1 msg",
    "[Nov 12 11:18:20.180] homey-matter[713]: [1794482300.180000][713:715] CHIP:SC: Received Sigma2 msg",
    "[Nov 12 11:18:20.230] homey-matter[713]: [1794482300.230000][713:715] CHIP:SC: Success status report received. Session was established"
  ].join("\n")},
  {name: "homey-pro.log.1", path: "샘플/허브/homey-pro.log.1", text: [
    "[Nov 12 11:18:23.112] homey-pro[304]: Homey [log][ManagerVirtualDevice][VirtualDeviceMatter:00000000-0000-4000-8000-000000001234] [OTA] set Default OTA Provider , nodeID : 4660, status : true",
    "[Nov 12 11:18:27.181] homey-pro[304]: Homey [log][ManagerVirtualDevice][VirtualDeviceMatter:00000000-0000-4000-8000-000000001234] [DeviceCallback] CapabilityId : alarm_contact, value : true, eventData : undefined"
  ].join("\n")},
  {name: "android_logcat_sample.log", path: "샘플/휴대폰/android_logcat_sample.log", text: [
    "1794482340.011 2028 2132 I Thing   : ThingSmartHardwareManager onFind: HgwBean{ip='192.0.2.30', gwId='demo-camera-01',}",
    "1794482340.020 2028 2132 D Thing-Network: NetManager.AddNewConnection, return sock: 110, port: 6668, ip: 192.0.2.30",
    '1794482340.500 2028 2140 I Thing   : [IPC] ThingSmartP2PSDK msg: {"p":"rtc_ice_state","l":"demo-phone","r":"demo-camera-01","nl":"192.0.2.11:44381","nr":"192.0.2.30:50750","tid":"demo-rtc"}',
    '1794482341.010 2028 2028 I Thing   : [IPC] DpHelper publishDps basic_private: {"105":true}',
    '1794482341.013 2028 2028 I Thing   : ThingCommPipeline publishDps() called with: dps = [{"105":true}], pipeline = [LAN]',
    "1794482341.014 2028 2028 I Thing   : ThingHardwareManagerImpl lan control send: devId = demo-camera-01 frameType = 13 lpv = 3.4",
    '1794482341.040 2028 2132 D Thing   : mqtt_protocol protocol: 4 topicId: demo-camera-01 data: {"data":{"dps":{"105":true}},"protocol":4} fromCloud: false',
    "1794482341.042 2028 2028 I Thing   : [IPC] DPPublishCallManager basic_private onPublishDpsSuccess"
  ].join("\n")}
];
