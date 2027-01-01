import Link from 'next/link';
import { ShieldCheck, ArrowLeft, Mail, AlertTriangle } from 'lucide-react';

export default function PrivacyNoticePage() {
  return (
    <main className="min-h-screen bg-[#f2f6f7] py-12 px-6">
      <div className="max-w-4xl mx-auto space-y-6">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a4f46] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Home
        </Link>

        <div className="bg-white rounded-2xl border border-slate-200 p-8 space-y-6 shadow-sm">
          <div className="space-y-2 border-b border-slate-200 pb-5">
            <span className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" /> DPDP Act &amp; Rules, 2025 Standalone Notice
            </span>
            <h1 className="text-2xl md:text-3xl font-bold text-slate-900">
              MediFind &amp; Remind — Privacy Notice &amp; Data Protection
            </h1>
            <p className="text-sm text-slate-600">
              Published in English, Tamil (தமிழ்), and Hindi (हिन्दी) per DPDP Rule 3 standalone notice standards.
            </p>
          </div>

          <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 flex items-start gap-3 text-sm text-amber-950">
            <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            <div>
              <strong>Non-Medical-Device Disclaimer:</strong> MediFind &amp; Remind is a pharmacy stock
              discovery and personal medication reminder tool only. It is not a medical device,
              clinical decision system, or substitute for professional medical advice. Always consult
              a qualified healthcare professional before changing any medication.
            </div>
          </div>

          <section className="space-y-4">
            <h2 className="text-lg font-bold text-slate-900">
              1. Multilingual Purpose Summary (English / தமிழ் / हिन्दी)
            </h2>
            <div className="grid md:grid-cols-3 gap-4 text-xs leading-relaxed">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="font-bold text-[#0a4f46]">English</div>
                <p>
                  <strong>Medication Alarms:</strong> Medicine names, schedule times, and local
                  Taken/Snooze/Skip logs are stored to ring timely pill reminders.
                </p>
                <p>
                  <strong>Caregiver Alerts:</strong> Notifies designated caregivers only when
                  CAREGIVER_ALERTS consent is explicitly enabled. Withdraw anytime in one tap.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="font-bold text-[#0a4f46]">தமிழ் (Tamil)</div>
                <p>
                  <strong>மருந்து நினைவூட்டல்கள்:</strong> சரியான நேரத்தில் மருந்து அலாரங்கள்
                  வழங்குவதற்காக மட்டுமே மருந்து நேரங்கள் மற்றும் பதிவுகள் பயன்படுத்தப்படும்.
                </p>
                <p>
                  <strong>பராமரிப்பாளர் எச்சரிக்கைகள்:</strong> உங்கள் வெளிப்படையான சம்மதத்துடன்
                  மட்டுமே குடும்பப் பராமரிப்பாளருக்கு அறிவிப்பு செல்லும்.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
                <div className="font-bold text-[#0a4f46]">हिन्दी (Hindi)</div>
                <p>
                  <strong>दवा अलार्म:</strong> समय पर दवा रिमाइंडर देने और खुराक लॉग करने के लिए
                  दवाओं के नाम और समय का उपयोग किया जाता है।
                </p>
                <p>
                  <strong>देखभालकर्ता अलर्ट:</strong> केवल सक्रिय CAREGIVER_ALERTS सहमति होने पर ही
                  परिवार के सदस्य को सूचना भेजी जाती है।
                </p>
              </div>
            </div>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-lg font-bold text-slate-900">
              2. On-Device vs. Cloud Sync Storage
            </h2>
            <p>
              <strong>Strictly On-Device:</strong> Locally created manual pill reminder schedules
              and local alarm notifications stay on your device unless you explicitly choose to wipe
              them on sign-out or account erasure.
            </p>
            <p>
              <strong>Synced to PostgreSQL (when signed in):</strong> Purpose-specific DPDP consent
              records, linked adherence action events, submitted privacy grievances, and (when enabled)
              caregiver links sync securely to the MediFind PostgreSQL database.
            </p>
          </section>

          <section className="space-y-2 text-sm text-slate-700 leading-relaxed">
            <h2 className="text-lg font-bold text-slate-900">
              3. Statutory Retention vs. Right to Erasure
            </h2>
            <p>
              You may withdraw consent per purpose or permanently erase your account inside the mobile
              app under <strong>DPDP Privacy &amp; Caregivers → Delete / Erase My Data</strong>. Upon
              erasure, non-statutory profile details, active session tokens, consents, offline device
              caches, and sharing links are revoked immediately. Security audit logs required for
              statutory compliance (minimum 1-year audit trail) remain protected under DPDP Rule 8.
            </p>
          </section>

          <section className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#0a4f46]" /> Grievance Officer Contact
              </div>
              <p className="text-xs text-slate-600">
                Email: <strong>medifindsupport@gmail.com</strong> (placeholder Grievance Officer desk) ·
                Statutory resolution SLA: within 90 days under DPDP Rules, 2025.
              </p>
            </div>
          </section>
        </div>
      </div>
    </main>
  );
}
