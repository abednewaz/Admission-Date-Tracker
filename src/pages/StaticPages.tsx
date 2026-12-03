import { Mail } from 'lucide-react';
import { useApp } from '../context/AppContext';
import type { AppRoute } from '../types';

export function StaticPages() {
  const { route, navigate, language, t } = useApp();
  const isBn = language === 'bn';

  const pageNav: { path: AppRoute; label: string }[] = [
    { path: '/about', label: t.footerAbout },
    { path: '/privacy', label: t.footerPrivacy },
    { path: '/disclaimer', label: t.footerDisclaimer },
    { path: '/contact', label: t.footerContact },
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Sub-navigation across info pages */}
      <nav aria-label={isBn ? 'তথ্য পাতাসমূহ' : 'Information pages'} className="flex flex-wrap items-center gap-2">
        {pageNav.map((item) => {
          const active = route === item.path;
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => navigate(item.path)}
              aria-current={active ? 'page' : undefined}
              className={`h-9 px-3.5 rounded-xl text-xs sm:text-sm font-bold transition-colors cursor-pointer ${
                active
                  ? 'bg-[var(--pri)] text-[var(--pri-fg)]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--text)]'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      <article className="theme-surface rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-8 shadow-[var(--shadow-card)] space-y-5 leading-relaxed">
        {route === '/about' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">
              {isBn ? 'Admission Tracker সম্পর্কে' : 'About Admission Tracker'}
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              {isBn
                ? 'Admission Tracker বাংলাদেশের স্নাতক ভর্তি পরীক্ষার্থীদের জন্য নির্মিত একটি স্বাধীন তথ্য প্ল্যাটফর্ম। পরীক্ষার তারিখ, আবেদনের সময়সীমা, যোগ্যতার শর্ত, নোটিশ এবং শিক্ষার্থী টুলস এক জায়গায় সাজানো রয়েছে।'
                : 'Admission Tracker is built for students preparing for undergraduate admission in Bangladesh. It brings exam dates, application deadlines, requirements, notices, and student utilities together in one fast interface.'}
            </p>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? 'বিশ্ববিদ্যালয় ও তারিখ খুঁজুন' : 'Search universities and dates'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'বিশ্ববিদ্যালয়ের নাম, সংক্ষিপ্ত কোড (যেমন DU, BUET, GST), ইউনিট বা তারিখ (যেমন 16 Jan) লিখে খুঁজুন। ধরন বা শাখা অনুযায়ী ফিল্টার করুন।'
                  : 'Search by university name, short code, unit, or date such as “DU”, “BUET”, “GST”, or “16 Jan”. Filter by status, public/private type, or study track.'}
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? 'ভর্তির যোগ্যতা যাচাই করুন' : 'Check admission requirements'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'যেকোনো বিশ্ববিদ্যালয়ের কার্ডে ক্লিক করে বিভাগভিত্তিক যোগ্যতা দেখুন। কোনো শর্ত অফিশিয়ালি যাচাইকৃত না হলে অনুমানের বদলে সরাসরি অফিশিয়াল পোর্টালের লিংক দেখানো হয়।'
                  : 'Click any university card to check eligibility by academic group. Whenever a rule has not been officially verified, Admission Tracker links directly to the university’s official portal rather than guessing.'}
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? 'ব্যক্তিগত ক্যালেন্ডার ও রিমাইন্ডার' : 'Calendar & Notifications'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'পছন্দের বিশ্ববিদ্যালয় মার্ক করে My Calendar-এ পরীক্ষার তারিখ দেখুন এবং পরীক্ষার ৭ দিন, ২ দিন, ২৪ ঘণ্টা ও ১ ঘণ্টা আগে পুশ রিমাইন্ডার পান।'
                  : 'Bookmark target universities to see their highlighted exam dates on My Calendar and receive reminders 7 days, 2 days, 24 hours, and 1 hour before exams.'}
              </p>
            </section>
          </>
        )}

        {route === '/privacy' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">
              {isBn ? 'গোপনীয়তা নীতি (Privacy Policy)' : 'Privacy Policy'}
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              {isBn
                ? 'Admission Tracker-এ কোনো অ্যাকাউন্ট বা লগইন ছাড়াই ভর্তি তথ্য ব্রাউজ করা যায়। তবে কিছু বৈশিষ্ট্য (বোর্ড রেজাল্ট, পুশ নোটিফিকেশন, রিভিউ, অ্যানালিটিক্স ও বিজ্ঞাপন) নিচের নির্দিষ্ট পদ্ধতিতে তথ্য প্রক্রিয়াকরণ করে।'
                : 'Admission Tracker lets you browse admission schedules without creating an account. Specific interactive features, infrastructure protections, analytics, and advertising process limited data strictly as disclosed below.'}
            </p>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? '১. শিক্ষা বোর্ড রেজাল্ট অনুসন্ধান' : '1. Education Board Result processing'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'Tools → Board Result ব্যবহার করলে আপনার নির্বাচিত পরীক্ষা, সাল, বোর্ড, রোল, রেজিস্ট্রেশন নম্বর এবং ক্যাপচা কোড সার্ভার রুট (/api/board-result) হয়ে Browserless রিমোট ব্রাউজার সেশনের মাধ্যমে সরাসরি অফিশিয়াল ওয়েবসাইট (educationboardresults.gov.bd)-এ পাঠানো হয়। ক্যাপচা সেশনটি স্বল্পস্থায়ী (~১২০ সেকেন্ড) এবং আপনার ব্যক্তিগত নম্বর বা মার্কশিট আমাদের ডাটাবেসে সংরক্ষণ করা হয় না।'
                  : 'When you use Tools → Board Result, your selected exam, year, board, roll number, registration number, and CAPTCHA input are sent through our serverless proxy (/api/board-result) to a headless Chromium session (Browserless) that queries educationboardresults.gov.bd in real time. Your inputs and marksheet results are never permanently saved in our database; temporary session state expires automatically within ~2 minutes.'}
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? '২. পুশ নোটিফিকেশন ও সাবস্ক্রিপশন ব্যবস্থাপনা' : '2. Push notification subscriptions'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'আপনি স্বেচ্ছায় নোটিফিকেশন চালু করলে ব্রাউজারের Web Push endpoint ও এনক্রিপশন কী (p256dh, auth), নির্বাচিত ভাষা, ইনস্টল অবস্থা এবং আপনার মার্ক করা বিশ্ববিদ্যালয়ের তালিকা Supabase (PostgreSQL) ডাটাবেসে সংরক্ষিত হয়। ব্রাউজার বারের ঘণ্টি আইকন → Unsubscribe চেপে যেকোনো সময় সার্ভার ও ব্রাউজার থেকে সাবস্ক্রিপশন সম্পূর্ণ মুছে ফেলতে পারবেন।'
                  : 'If you opt in to notifications, your browser Web Push endpoint, encryption keys (p256dh, auth), language preference, standalone install state, and marked university names are stored in Supabase (PostgreSQL) solely to deliver exam reminders and verified circulars. You can tap the Bell icon → Unsubscribe at any time to remove your subscription from both our database and your browser.'}
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? '৩. ব্যবহারকারীর রিভিউ ও নিরাপত্তা রেট-লিমিটিং' : '3. User reviews & rate-limit security'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'আপনার জমা দেওয়া রেটিং, ঐচ্ছিক নাম ও রিভিউ Supabase ডাটাবেসে সংরক্ষিত হয় এবং সাইটে প্রদর্শিত হয়। অপব্যবহার রোধে API রুটগুলো সংক্ষিপ্ত সময়ের জন্য ক্লায়েন্ট IP ঠিকানার একমুখী SHA-256 হ্যাশ (Upstash Redis বা ইন-মেমোরি কাউন্টারে) প্রক্রিয়াকরণ করতে পারে।'
                  : 'Reviews you submit (star rating, optional name, and feedback message) are stored in Supabase and displayed publicly on the home page. To protect endpoints from abuse and spam, API routes enforce rate limiting using temporary one-way SHA-256 hashes of request IP addresses (in memory or via Upstash Redis); raw IPs are not stored permanently by the application.'}
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? '৪. তৃতীয় পক্ষের সেবা, অ্যানালিটিক্স ও বিজ্ঞাপন' : '4. Third-party services, analytics & advertising'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'এই ওয়েবসাইটটি ট্র্যাফিক বিশ্লেষণের জন্য Google Analytics (G-250GLKNKZ0), বিজ্ঞাপনের জন্য Google AdSense (ca-pub-4638025429689942), ফন্ট লোডিংয়ের জন্য Google Fonts এবং হোস্টিং ও ডেটা সিঙ্কের জন্য Vercel ও GitHub ব্যবহার করে। তৃতীয় পক্ষের সেবাসমূহ তাদের নিজস্ব গোপনীয়তা নীতি অনুযায়ী কুকি বা ডিভাইস শনাক্তকারী ব্যবহার করতে পারে।'
                  : 'We use Google Analytics (G-250GLKNKZ0) for aggregate usage analytics, Google AdSense (ca-pub-4638025429689942) to serve advertisements, Google Fonts for typography, Vercel for serverless hosting, and GitHub to host verified public snapshot data. These providers may process standard request metadata or cookies under their own privacy policies.'}
              </p>
            </section>

            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? '৫. ব্রাউজার লোকাল স্টোরেজ ও অফলাইন ক্যাশ' : '5. Local browser storage & offline cache'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'আপনার সংরক্ষিত বিশ্ববিদ্যালয়, রঙের থিম, ডার্ক/লাইট মোড, ভাষা, টিউটোরিয়াল অবস্থা এবং সর্বশেষ সফল সিঙ্ক ক্যাশ আপনার ডিভাইসের localStorage ও PWA সার্ভিস ওয়ার্কার ক্যাশে সংরক্ষিত থাকে। ব্রাউজার ডাটা পরিষ্কার করে এগুলো যেকোনো সময় মুছে ফেলা যায়।'
                  : 'Marked universities, colour themes, Dark/Light mode, language preference, tour/update flags, and your last synced offline snapshot are stored in browser localStorage and the PWA cache so the site remains fast offline. Clearing site data removes all local entries immediately.'}
              </p>
            </section>
          </>
        )}

        {route === '/disclaimer' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">
              {isBn ? 'দায়মুক্তি (Disclaimer)' : 'Disclaimer'}
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              {isBn
                ? 'Admission Tracker একটি স্বাধীন শিক্ষার্থী তথ্য সেবা। এটি কোনো বিশ্ববিদ্যালয় বা সরকারি ভর্তি কর্তৃপক্ষের অংশ নয় বা তাদের দ্বারা অনুমোদিত নয়।'
                : 'Admission Tracker is an independent student information service. It is not a university or admission authority and is not affiliated with any institution unless explicitly stated.'}
            </p>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? 'তথ্যের নির্ভুলতা' : 'Information accuracy'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'আমরা বিশ্ববিদ্যালয়ের অফিশিয়াল ওয়েবসাইট ও বিজ্ঞপ্তি পর্যবেক্ষণ করে তথ্য প্রকাশ করি। তবে ভর্তি পরীক্ষার তারিখ ও যোগ্যতার নিয়ম স্বল্প সময়ের নোটিশে পরিবর্তিত হতে পারে এবং স্বয়ংক্রিয় যাচাইয়ের প্রযুক্তিগত সীমাবদ্ধতা থাকতে পারে।'
                  : 'We track official university portals and circulars to publish schedules and notices. Dates and eligibility requirements can change at short notice, and automated checks can have technical limitations.'}
              </p>
            </section>
            <section className="space-y-2">
              <h2 className="text-base font-bold text-[var(--pri)]">
                {isBn ? 'গুরুত্বপূর্ণ তথ্য সবসময় যাচাই করুন' : 'Always verify critical details'}
              </h2>
              <p className="text-sm text-[var(--muted)]">
                {isBn
                  ? 'আবেদন ফি পরিশোধ, ফর্ম জমা বা পরীক্ষা কেন্দ্রে যাওয়ার আগে সর্বদা সংশ্লিষ্ট বিশ্ববিদ্যালয়ের অফিশিয়াল ওয়েবসাইট থেকে চূড়ান্ত বিজ্ঞপ্তি নিশ্চিত করুন।'
                  : 'Before paying an application fee, submitting an application, or travelling to an exam centre, always confirm the latest official circular from the relevant university or admission authority.'}
              </p>
            </section>
          </>
        )}

        {route === '/contact' && (
          <>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-[var(--text)]">
              {isBn ? 'যোগাযোগ' : 'Contact'}
            </h1>
            <p className="text-sm sm:text-base text-[var(--muted)]">
              {isBn
                ? 'ভুলের কোনো তারিখ, বাদ পড়া ইউনিট অথবা নতুন অফিশিয়াল নোটিশ জানাতে চাইলে বিশ্ববিদ্যালয়ের নাম, ইউনিট ও অফিশিয়াল সূত্রের লিংকসহ ইমেইল করুন।'
                : 'Found an incorrect admission date, missing unit, or an official circular that should be updated? Send the university name, unit, and official source link so it can be verified promptly.'}
            </p>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
                  {isBn ? 'সমস্যা বা সংশোধন জানান' : 'Report an issue'}
                </div>
                <div className="text-sm font-bold text-[var(--text)] mt-0.5 break-all sm:break-words">
                  the.abednewaz@gmail.com
                </div>
              </div>
              <a
                href="mailto:the.abednewaz@gmail.com?subject=Admission%20Tracker%20%E2%80%93%20Report%20an%20Issue"
                className="h-11 px-4 rounded-xl bg-[var(--pri)] text-[var(--pri-fg)] text-sm font-bold inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity shrink-0"
              >
                <Mail className="h-4 w-4" />
                <span>{isBn ? 'ইমেইল পাঠান' : 'Send Email'}</span>
              </a>
            </div>
          </>
        )}
      </article>
    </div>
  );
}
