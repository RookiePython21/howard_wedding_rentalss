import Navbar from '../components/layout/Navbar'
import Footer from '../components/layout/Footer'
import { SEO } from '../components/SEO'

const linkClass = 'text-[#c9a96e] hover:text-[#a8813e] transition-colors'

function Divider() {
  return <div className="w-full h-px bg-cream-200" />
}

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen flex flex-col">
      <SEO
        title="Privacy Policy"
        url="https://www.howardweddingrentals.com/privacy"
        description="How Howard Wedding Rentals handles your information: what we collect, why, and how to ask us to delete it."
      />
      <Navbar />
      <main className="flex-1 pt-24 pb-20">

        {/* Hero banner */}
        <div className="bg-[#2c1f0e] py-16 sm:py-20">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 text-center">
            <p className="font-raleway text-xs tracking-widest uppercase text-[#c9a96e] mb-4">
              Legal
            </p>
            <h1 className="font-playfair text-4xl sm:text-5xl text-white leading-tight mb-4">
              Privacy Policy
            </h1>
            <div className="w-12 h-0.5 bg-[#c9a96e] mx-auto mb-4" />
            <p className="font-raleway text-sm text-white/50">Effective date: November 5, 2026</p>
          </div>
        </div>

        {/* Content */}
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-16 sm:py-20">
          <div className="prose-styles space-y-10 font-raleway text-[#6b5744] text-sm leading-relaxed">

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">1. Who we are</h2>
              <p>
                Howard Wedding Rentals ("we," "us," or "our") rents church pews and other wedding furniture for weddings in and around Owensboro, Kentucky. This page explains, in plain words, what information we collect through howardweddingrentals.com, our online estimate tool, and our Facebook and Instagram ads and lead forms, and what we do with it.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">2. What we collect</h2>
              <p className="mb-3">Depending on how you use the site, we may collect:</p>
              <ul className="list-disc list-inside space-y-2 ml-2">
                <li><strong>Contact details</strong> — your name, phone number, and email address, if you send us a message, ask us to send you your estimate, or fill out a form</li>
                <li><strong>Wedding details</strong> — your wedding date, venue or venue city, and guest count or number of pews</li>
                <li><strong>Estimate details</strong> — when you use the estimate tool, we save the estimate you see (pews, wedding date, the venue or address you typed, and the estimated total), along with a random visit ID, the page and ad that brought you to us, and the website that referred you</li>
                <li><strong>Call taps</strong> — when you tap a phone number on the site, we record that tap and which button it was</li>
                <li><strong>Usage data</strong> — pages visited, device and browser type, and similar information collected by Google Analytics (through Firebase) and the Meta pixel</li>
                <li><strong>Seating chart tool</strong> — if you save a seating chart or enter your email to export one, we keep that email and your chart so you can come back to it</li>
              </ul>
              <p className="mt-3">
                We do not collect payment card information on this site.
              </p>
              {/* Digital planning shop. Shown with the shop. Owner reviews this wording before launch. */}
              {import.meta.env.VITE_PLAN_SHOP === 'on' && (
                <ul className="list-disc list-inside space-y-2 ml-2 mt-3">
                  <li><strong>Planning tools</strong> — your planning dashboard is made and saved on your own device. We receive it only if you ask us to email it to you. We then use it to make the PDF, and erase it once the email is sent, or after 7 days if it cannot be sent</li>
                  <li><strong>Free town budget</strong> — we keep your email, town, guest count, what you picked, and your budget and date if you give them, so we can build and send your budget. The request is erased after 30 days, unless you buy the online planner and have not opened it yet. An AI service searches the web with the town and the kind of vendor, never your email or guest count</li>
                  <li><strong>Planning emails</strong> — when you ask us to email your free budget or report, we also send planning tips and offers. Every one has an unsubscribe link, and we stop when you use it. We keep a record that you signed up or unsubscribed, and whether an email was delivered, opened or clicked. We also keep the date you signed up and which ad or link brought you, and match it to anything you buy, so we know which ads work. If you asked before December 26, 2026, you get these only if you ticked the box for them</li>
                  <li><strong>Digital orders</strong> — Stripe takes the payment on its own page. We keep your email, what you bought, the amounts, refunds, and when you downloaded your files. We never receive your full card number</li>
                  <li><strong>Online wedding planner</strong> — if you buy it, we store the plan you build (vendors, prices, payments, dates and notes) so it opens on your devices. We do not use it for ads. You can erase it any time from the planner. Payment reminders go out only if you switch them on</li>
                  <li><strong>Wedding websites</strong> — if a couple uses our website and guest list, we store what they publish and the guest names, replies, meals and allergies they or their guests enter. We use it only to run that couple's website and guest list, never for ads. The couple controls it and can remove a guest any time. We never ask for guest phone numbers or email addresses. Hosting lasts 18 months, and we erase the guest list, replies and photo 30 days after it ends. Guests can ask the couple or us to correct or remove their reply</li>
                  <li><strong>Planning tool visits</strong> — a random visit ID, which planning pages and buttons were used, and which ad brought you. We leave out your budget, guest count, and names</li>
                  <li><strong>Workbooks you fill in</strong> — these stay with you. The tools that read them run on your own device and do not upload them</li>
                </ul>
              )}
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">3. Meta (Facebook and Instagram) lead forms</h2>
              <p>
                If you fill out a lead form on one of our Facebook or Instagram ads, Meta passes us the answers you give. That may include your name, phone number, email address, wedding date, venue city, and guest count. We receive only what the form asks for, and we use it to follow up on your request. Meta handles the form itself under its own privacy policy.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">4. Why we collect it</h2>
              <p className="mb-3">We use your information to:</p>
              <ul className="list-disc list-inside space-y-2 ml-2">
                <li>Prepare an estimate for your wedding</li>
                <li>Contact you back about your estimate or booking</li>
                <li>Confirm and coordinate your rental</li>
                <li>Understand how people use the site, and make it easier to use</li>
                <li>Measure whether our ads are reaching couples who are planning weddings</li>
              </ul>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">5. Cookies, the Meta pixel, and analytics</h2>
              <p>
                The site uses Google Analytics (through Firebase) and the Meta pixel. These use cookies or similar tools to count visits and to record actions such as getting an estimate, tapping to call, or sending a message. Meta may use that information to show our ads and measure results, under Meta's own policies. You can block cookies in your browser settings, and you can control ad settings in your Facebook and Instagram accounts. The site will still work.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">6. We do not sell your information</h2>
              <p>
                We do not sell or rent your personal information. We share it only with the service providers that run the site and our ads (such as Google, Meta, {import.meta.env.VITE_PLAN_SHOP === 'on' ? 'Stripe, our email service, our AI search service, ' : ''}and our hosting provider), and only as needed to do that, or when the law requires it.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">7. How long we keep it</h2>
              <p>
                We keep your information for as long as we need it to answer you, serve your booking, and keep our business records, or as the law requires. After that we delete it.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">8. Asking us to delete or correct your information</h2>
              <p>
                You can ask to see, correct, or delete what we have about you at any time. Email{' '}
                <a href="mailto:logan08516@gmail.com" className={linkClass}>
                  logan08516@gmail.com
                </a>{' '}
                or call{' '}
                <a href="tel:+12709035890" className={linkClass}>
                  270.903.5890
                </a>
                . Tell us the name and phone number or email you used, and we will take care of it.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">9. Changes to this policy</h2>
              <p>
                If we change this policy, we will post the new version here with a new effective date.
              </p>
            </div>

            <Divider />

            <div>
              <h2 className="font-playfair text-xl text-[#2c1f0e] mb-3">10. Contact</h2>
              <p>
                Questions about this policy? Email{' '}
                <a href="mailto:contact@howardweddingrentals.com" className={linkClass}>
                  contact@howardweddingrentals.com
                </a>{' '}
                or call{' '}
                <a href="tel:+12709035890" className={linkClass}>
                  270.903.5890
                </a>
                .
              </p>
            </div>

          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
