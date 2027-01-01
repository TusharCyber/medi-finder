import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

class AppLangNotifier extends StateNotifier<String> {
  static const _langKey = 'medifind_ui_language';

  AppLangNotifier() : super('en') {
    _load();
  }

  Future<void> _load() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString(_langKey);
      if (saved == 'en' || saved == 'ta' || saved == 'hi') {
        state = saved!;
      }
    } catch (_) {
      // Ignore storage read failure in widget tests or restricted environments
    }
  }

  Future<void> setLanguage(String lang) async {
    if (lang != 'en' && lang != 'ta' && lang != 'hi') return;
    state = lang;
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setString(_langKey, lang);
    } catch (_) {
      // Ignore
    }
  }
}

final appLangProvider = StateNotifierProvider<AppLangNotifier, String>(
  (ref) => AppLangNotifier(),
);

class LocalizedStrings {
  LocalizedStrings._();

  static const List<({String code, String label})> supportedLanguages = [
    (code: 'en', label: 'English'),
    (code: 'ta', label: 'தமிழ்'),
    (code: 'hi', label: 'हिन्दी'),
  ];

  static const Map<String, Map<String, String>> _strings = {
    'en': {
      'doctorRxTitle': 'Doctor Prescriptions',
      'privacyTitle': 'DPDP Privacy & Caregivers',
      'claimSectionTitle': 'Claim Doctor Prescription via QR / Code',
      'qrHint': 'Paste prescription QR link, deep link, or code',
      'paste': 'Paste',
      'previewRx': 'Preview Rx',
      'claimAndSave': 'Claim & Save Offline',
      'doctorShareConsent':
          'I explicitly consent (DOCTOR_SHARE) to link this verified doctor so they can view this prescription and my adherence summary. (Optional until checked; revocable anytime)',
      'alarmsConsent':
          'Activate offline pill alarm reminders (MEDICATION_ALARMS) for these medicines.',
      'consentRequiredWarn':
          'Please tick the explicit DOCTOR_SHARE consent checkbox before linking this prescription.',
      'offlineAlarmsTitle': 'Offline Pill Alarms',
      'taken': 'Taken',
      'snooze15m': 'Snooze 15m',
      'skip': 'Skip',
      'claimedArchiveTitle': 'Claimed Prescriptions Archive',
      'findNearbyStock': 'Find Nearby Stock',
      'downloadPdf': 'Signed PDF',
      'syncNow': 'Sync Now',
      'queuedOffline': 'queued offline',
      'adherence7d': '7-Day Adherence',
      'adherence30d': '30-Day Adherence',
      'noAlarmsYet':
          'No active prescription alarms yet. Claim a signed Rx above to generate offline reminders.',
      'noClaimedRxYet':
          'No claimed doctor prescriptions yet. Scan or paste a prescription QR code above.',
      'privacySubtitle':
          'Manage consent per purpose, caregiver alerts, grievances, and data erasure.',
      'caregiversTitle': 'Family & Caregiver Alerts',
      'inviteCaregiver': 'Invite Caregiver',
      'revoke': 'Revoke',
      'grievancesTitle': 'Privacy Grievances (DPDP Act)',
      'submitGrievance': 'Submit Grievance',
      'deleteMyData': 'Delete / Erase My Data',
      'eraseWarning':
          'This immediately erases your non-statutory profile details, revokes all doctor and caregiver links, withdraws all active consents, clears offline data, and signs you out. Statutory prescription/audit records remain protected per law.',
      'typeDeletePrompt': 'Type DELETE to permanently confirm:',
      'confirmErase': 'Erase My Data',
      'scanQrCamera': 'Scan QR',
      'qrScannerTitle': 'Scan Prescription QR',
      'qrScannerHint': 'Point your camera at the MediFind Rx QR code.',
      'qrInvalidDomain': 'Unrecognized QR domain. Only MediFind prescription QR links are accepted.',
      'qrInvalidFormat': 'Invalid QR code. Scan a valid MediFind prescription QR or enter the code manually.',
      'cameraDeniedTitle': 'Camera Permission Required',
      'cameraDeniedBody': 'Allow camera access in system settings to scan QR codes, or enter/paste the claim code manually.',
      'exactAlarmTitle': 'Enable Exact Pill Alarms',
      'exactAlarmBody': 'MediFind needs Android exact alarm permission so medication reminders ring on time even in idle mode. We only use this for your confirmed pill schedules.',
      'openAlarmSettings': 'Open Alarm Settings',
      'later': 'Later',
      'batteryTipsButton': 'Battery & Alarm Tips',
      'batteryTipsTitle': 'Keep Pill Alarms Reliable',
      'batteryTipsBody': 'Some Android devices pause alarms aggressively in the background:\n• Xiaomi / Redmi / POCO (MIUI/HyperOS): App Info → Battery saver → No restrictions + enable Autostart.\n• OPPO / Realme / vivo: Enable Allow Background Activity & Auto-launch.\n• OnePlus: Battery Optimization → Don’t optimize.\n• Samsung: Battery → Background usage limits → add MediFind to Never auto sleeping apps.',
      'alarmsActiveBadge': 'OS Alarms Scheduled',
      'pillAlarmsTitle': 'Pill Alarms & Schedules',
      'addManualReminder': 'Add Reminder',
      'editReminder': 'Edit Reminder',
      'deleteReminder': 'Delete Reminder',
      'medicineNameLabel': 'Medicine Name (e.g. Paracetamol)',
      'strengthLabel': 'Strength (e.g. 650 mg)',
      'dosageLabel': 'Dosage Instructions (e.g. 1 tablet)',
      'mealRelationLabel': 'Meal Timing',
      'alarmTimesLabel': 'Alarm Times (comma-separated HH:mm, e.g. 08:00, 20:00)',
      'saveReminder': 'Save Reminder',
      'nonMedicalDisclaimer': 'Personal reminder & pharmacy finder only — not a medical device. Consult a doctor for clinical advice.',
      'logoutConfirmTitle': 'Sign Out of MediFind?',
      'logoutManualCountMsg': 'You have {count} local manual pill reminder(s) stored on this device. Signed-in session tokens will be revoked.',
      'logoutKeepLocalBtn': 'Sign out & keep local reminders',
      'logoutClearAllBtn': 'Sign out & clear all local reminders',
      'staySignedIn': 'Cancel',
    },
    'ta': {
      'doctorRxTitle': 'மருத்துவர் மருந்து சீட்டுகள்',
      'privacyTitle': 'தனியுரிமை & பராமரிப்பாளர்',
      'claimSectionTitle': 'QR / குறியீடு மூலம் மருந்து சீட்டைப் பெறவும்',
      'qrHint': 'மருந்து சீட்டு QR இணைப்பு அல்லது குறியீட்டை ஒட்டவும்',
      'paste': 'ஒட்டு',
      'previewRx': 'முன்னோட்டம்',
      'claimAndSave': 'உறுதி செய்து ஆஃப்லைனில் சேமிக்கவும்',
      'doctorShareConsent':
          'இந்த மருந்து சீட்டையும் எனது மருந்து எடுப்பு விகிதத்தையும் சரிபார்க்கப்பட்ட மருத்துவருடன் பகிர (DOCTOR_SHARE) நான் வெளிப்படையாக சம்மதிக்கிறேன். (எப்போதும் திரும்பப் பெறலாம்)',
      'alarmsConsent':
          'இந்த மருந்துகளுக்கான ஆஃப்லைன் நினைவூட்டல் அலாரங்களை (MEDICATION_ALARMS) இயக்கவும்.',
      'consentRequiredWarn':
          'மருந்து சீட்டை இணைப்பதற்கு முன் DOCTOR_SHARE சம்மதப் பெட்டியைத் தேர்ந்தெடுக்கவும்.',
      'offlineAlarmsTitle': 'ஆஃப்லைன் மருந்து அலாரங்கள்',
      'taken': 'எடுத்தேன்',
      'snooze15m': '15 நிமிடம் தள்ளிவை',
      'skip': 'தவிர்',
      'claimedArchiveTitle': 'சேமித்த மருந்து சீட்டுகள்',
      'findNearbyStock': 'அருகிலுள்ள கடைகளில் தேடு',
      'downloadPdf': 'கையொப்பமிட்ட PDF',
      'syncNow': 'இப்போது ஒத்திசை',
      'queuedOffline': 'ஆஃப்லைனில் வரிசையில்',
      'adherence7d': '7-நாள் ஒழுங்கு',
      'adherence30d': '30-நாள் ஒழுங்கு',
      'noAlarmsYet':
          'செயலில் உள்ள அலாரங்கள் இல்லை. மேலே உள்ள மருந்து சீட்டைச் சேமிக்கவும்.',
      'noClaimedRxYet':
          'மருந்து சீட்டுகள் எதுவும் இல்லை. மேலே QR குறியீட்டை உள்ளிடவும்.',
      'privacySubtitle':
          'நோக்கம் வாரியான சம்மதம், பராமரிப்பாளர் எச்சரிக்கைகள் மற்றும் தரவு நீக்கத்தை நிர்வகிக்கவும்.',
      'caregiversTitle': 'குடும்பப் பராமரிப்பாளர் எச்சரிக்கைகள்',
      'inviteCaregiver': 'பராமரிப்பாளரை அழைக்கவும்',
      'revoke': 'ரத்து செய்',
      'grievancesTitle': 'தனியுரிமை புகார்கள் (DPDP)',
      'submitGrievance': 'புகார் சமர்ப்பிக்கவும்',
      'deleteMyData': 'என் தரவை நீக்கு / அழி',
      'eraseWarning':
          'இது உங்கள் சுயவிவரத் தகவலை உடனடியாக அழித்து, மருத்துவர்/பராமரிப்பாளர் இணைப்புகளை ரத்து செய்து உங்களை வெளியேற்றும்.',
      'typeDeletePrompt': 'உறுதிப்படுத்த DELETE என தட்டச்சு செய்யவும்:',
      'confirmErase': 'தரவை அழி',
      'scanQrCamera': 'QR ஸ்கேன்',
      'qrScannerTitle': 'மருந்து சீட்டு QR ஸ்கேன்',
      'qrScannerHint': 'மருந்து சீட்டில் உள்ள MediFind QR குறியீட்டை நோக்கி காட்டவும்.',
      'qrInvalidDomain': 'அங்கீகரிக்கப்படாத QR தளம். MediFind மருந்து சீட்டு QR மட்டுமே ஏற்கப்படும்.',
      'qrInvalidFormat': 'தவறான QR குறியீடு. சரியான மருந்து சீட்டு QR அல்லது குறியீட்டை உள்ளிடவும்.',
      'cameraDeniedTitle': 'கேமரா அனுமதி தேவை',
      'cameraDeniedBody': 'QR ஸ்கேன் செய்ய கேமரா அனுமதியை இயக்கவும் அல்லது குறியீட்டை கைமுறையாக உள்ளிடவும்.',
      'exactAlarmTitle': 'சரியான நேர அலாரம் அனுமதி',
      'exactAlarmBody': 'மருந்து நினைவூட்டல்கள் சரியான நேரத்தில் ஒலிக்க Android Exact Alarm அனுமதி தேவை.',
      'openAlarmSettings': 'அலாரம் அமைப்புகள்',
      'later': 'பிறகு',
      'batteryTipsButton': 'பேட்டரி & அலாரம் குறிப்புகள்',
      'batteryTipsTitle': 'அலாரங்கள் தவறாமல் ஒலிக்க',
      'batteryTipsBody': 'சில ஆண்ட்ராய்டு போன்கள் பின்புல அலாரங்களைத் தடுக்கலாம்:\n• Xiaomi/Redmi: Battery saver → No restrictions & Autostart.\n• OPPO/Realme/vivo: Background activity அனுமதிக்கவும்.\n• OnePlus: Don’t optimize.\n• Samsung: Never auto sleeping apps பட்டியலில் சேர்க்கவும்.',
      'alarmsActiveBadge': 'அலாரங்கள் அமைக்கப்பட்டன',
      'pillAlarmsTitle': 'மருந்து அலாரங்கள்',
      'addManualReminder': 'நினைவூட்டல் சேர்',
      'editReminder': 'திருத்து',
      'deleteReminder': 'நீக்கு',
      'medicineNameLabel': 'மருந்து பெயர்',
      'strengthLabel': 'அளவு (உதா. 650 mg)',
      'dosageLabel': 'எடுக்கும் முறை',
      'mealRelationLabel': 'உணவு நேரம்',
      'alarmTimesLabel': 'அலாரம் நேரங்கள் (08:00, 20:00)',
      'saveReminder': 'சேமி',
      'nonMedicalDisclaimer': 'இது தனிப்பட்ட நினைவூட்டல் கருவி மட்டுமே — மருத்துவ சாதனம் அல்ல.',
      'logoutConfirmTitle': 'MediFind இலிருந்து வெளியேறவா?',
      'logoutManualCountMsg': 'இந்த சாதனத்தில் {count} உள்ளூர் மருந்து நினைவூட்டல்கள் உள்ளன. கணக்கு டோக்கன்கள் ரத்து செய்யப்படும்.',
      'logoutKeepLocalBtn': 'வெளியேறு & உள்ளூர் நினைவூட்டல்களை வைத்திரு',
      'logoutClearAllBtn': 'வெளியேறு & அனைத்தையும் அழி',
      'staySignedIn': 'ரத்து செய்',
    },
    'hi': {
      'doctorRxTitle': 'डॉक्टर प्रिस्क्रिप्शन',
      'privacyTitle': 'DPDP प्राइवेसी और देखभालकर्ता',
      'claimSectionTitle': 'QR / कोड से प्रिस्क्रिप्शन क्लेम करें',
      'qrHint': 'प्रिस्क्रिप्शन QR लिंक, डीप लिंक या कोड पेस्ट करें',
      'paste': 'पेस्ट',
      'previewRx': 'प्रीव्यू देखें',
      'claimAndSave': 'क्लेम करें और ऑफलाइन सेव करें',
      'doctorShareConsent':
          'मैं सत्यापित डॉक्टर के साथ यह प्रिस्क्रिप्शन और दवा पालन विवरण साझा करने (DOCTOR_SHARE) की स्पष्ट सहमति देता/देती हूँ। (कभी भी वापस लिया जा सकता है)',
      'alarmsConsent':
          'इन दवाओं के लिए ऑफलाइन दवा अलार्म (MEDICATION_ALARMS) सक्रिय करें।',
      'consentRequiredWarn':
          'लिंक करने से पहले कृपया स्पष्ट DOCTOR_SHARE सहमति बॉक्स चुनें।',
      'offlineAlarmsTitle': 'ऑफलाइन दवा अलार्म',
      'taken': 'दवा ली',
      'snooze15m': '15 मि. स्नूज़',
      'skip': 'छोड़ें',
      'claimedArchiveTitle': 'क्लेम किए गए प्रिस्क्रिप्शन',
      'findNearbyStock': 'नज़दीकी स्टॉक खोजें',
      'downloadPdf': 'हस्ताक्षरित PDF',
      'syncNow': 'अभी सिंक करें',
      'queuedOffline': 'ऑफलाइन कतार में',
      'adherence7d': '7-दिन पालन',
      'adherence30d': '30-दिन पालन',
      'noAlarmsYet':
          'अभी कोई सक्रिय अलार्म नहीं है। ऑफलाइन रिमाइंडर के लिए ऊपर प्रिस्क्रिप्शन क्लेम करें।',
      'noClaimedRxYet':
          'अभी कोई प्रिस्क्रिप्शन नहीं है। ऊपर QR लिंक या कोड पेस्ट करें।',
      'privacySubtitle':
          'प्रत्येक उद्देश्य के लिए सहमति, देखभालकर्ता अलर्ट, शिकायत और डेटा हटाने को नियंत्रित करें।',
      'caregiversTitle': 'परिवार और देखभालकर्ता अलर्ट',
      'inviteCaregiver': 'देखभालकर्ता आमंत्रित करें',
      'revoke': 'हटाएं',
      'grievancesTitle': 'प्राइवेसी शिकायतें (DPDP Act)',
      'submitGrievance': 'शिकायत दर्ज करें',
      'deleteMyData': 'मेरा डेटा हटाएं / मिटाएं',
      'eraseWarning':
          'यह आपकी गैर-वैधानिक प्रोफ़ाइल तुरंत मिटा देगा, सभी डॉक्टर/देखभालकर्ता लिंक रद्द कर देगा, ऑफलाइन कैश साफ करेगा और लॉगआउट कर देगा।',
      'typeDeletePrompt': 'स्थायी पुष्टि के लिए DELETE लिखें:',
      'confirmErase': 'डेटा मिटाएं',
      'scanQrCamera': 'QR स्कैन करें',
      'qrScannerTitle': 'प्रिस्क्रिप्शन QR स्कैन',
      'qrScannerHint': 'MediFind प्रिस्क्रिप्शन QR कोड पर कैमरा रखें।',
      'qrInvalidDomain': 'अमान्य QR डोमेन। केवल MediFind प्रिस्क्रिप्शन QR लिंक स्वीकार किए जाते हैं।',
      'qrInvalidFormat': 'अमान्य QR कोड। सही प्रिस्क्रिप्शन QR स्कैन करें या कोड मैन्युअल दर्ज करें।',
      'cameraDeniedTitle': 'कैमरा अनुमति आवश्यक है',
      'cameraDeniedBody': 'QR स्कैन करने के लिए कैमरा अनुमति दें या क्लेम कोड मैन्युअल दर्ज करें।',
      'exactAlarmTitle': 'सटीक दवा अलार्म सक्षम करें',
      'exactAlarmBody': 'दवा रिमाइंडर सही समय पर बजने के लिए Android Exact Alarm अनुमति आवश्यक है।',
      'openAlarmSettings': 'अलार्म सेटिंग खोलें',
      'later': 'बाद में',
      'batteryTipsButton': 'बैटरी और अलार्म सुझाव',
      'batteryTipsTitle': 'अलार्म को विश्वसनीय रखें',
      'batteryTipsBody': 'कुछ Android फोन बैकग्राउंड अलार्म रोक सकते हैं:\n• Xiaomi/Redmi: Battery saver → No restrictions और Autostart चालू करें।\n• OPPO/Realme/vivo: Background activity अनुमति दें।\n• OnePlus: Don’t optimize चुनें।\n• Samsung: Never auto sleeping apps में जोड़ें।',
      'alarmsActiveBadge': 'OS अलार्म सेट हैं',
      'pillAlarmsTitle': 'दवा अलार्म और समय',
      'addManualReminder': 'अलार्म जोड़ें',
      'editReminder': 'संपादित करें',
      'deleteReminder': 'हटाएं',
      'medicineNameLabel': 'दवा का नाम',
      'strengthLabel': 'मात्रा (जैसे 650 mg)',
      'dosageLabel': 'खुराक निर्देश',
      'mealRelationLabel': 'भोजन का समय',
      'alarmTimesLabel': 'अलार्म समय (08:00, 20:00)',
      'saveReminder': 'सेव करें',
      'nonMedicalDisclaimer': 'यह केवल व्यक्तिगत रिमाइंडर और फ़ार्मेसी खोज ऐप है — चिकित्सा उपकरण नहीं।',
      'logoutConfirmTitle': 'MediFind से साइन आउट करें?',
      'logoutManualCountMsg': 'इस डिवाइस पर {count} स्थानीय दवा रिमाइंडर सहेजे गए हैं। सेशन टोकन रद्द कर दिए जाएंगे।',
      'logoutKeepLocalBtn': 'साइन आउट करें और स्थानीय रिमाइंडर रखें',
      'logoutClearAllBtn': 'साइन आउट करें और सभी स्थानीय रिमाइंडर हटाएं',
      'staySignedIn': 'रद्द करें',
    },
  };

  static String t(String lang, String key) {
    final map = _strings[lang] ?? _strings['en']!;
    return map[key] ?? _strings['en']![key] ?? key;
  }
}
