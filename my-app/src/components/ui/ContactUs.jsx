import { useState } from 'react';
import { Card } from './card';
import '../../css/Home.css';

const CONTACT_EMAIL = 'raja6248640@gmail.com';
const CONTACT_PHONE = '+91-9306919192';

// There is no contact endpoint on the API, so the form opens the visitor's mail app
// with the message filled in instead of pretending it was sent.
const ContactUs = () => {
  const [opened, setOpened] = useState(false);

  const handleSubmit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const subject = String(fd.get('subject') || '').trim();
    const body = `${String(fd.get('message') || '').trim()}\n\n${fd.get('name')} <${fd.get('email')}>`;
    window.location.href = `mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    setOpened(true);
  };

  return (
    <section className="artists-section contact-block" id="cu" aria-labelledby="contact-title">
      <div className="section-header">
        <p className="eyebrow">Contact</p>
        <h2 id="contact-title" className="section-title">Talk to us</h2>
        <p className="section-description">
          Planning something and not sure who to book? Write to us and a person will reply.
        </p>
      </div>

      <div className="contact-grid">
        <Card className="contact-card">
          <h3 className="contact-card__title">Get in touch</h3>
          <ul className="contact-list">
            <li>
              <span className="contact-list__icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><polyline points="3 7 12 13 21 7" /></svg>
              </span>
              <div>
                <h4>Email</h4>
                <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
              </div>
            </li>
            <li>
              <span className="contact-list__icon" aria-hidden="true">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z" /></svg>
              </span>
              <div>
                <h4>Phone</h4>
                <a href={`tel:${CONTACT_PHONE.replace(/[^+\d]/g, '')}`}>{CONTACT_PHONE}</a>
              </div>
            </li>
          </ul>
        </Card>

        <Card className="contact-card">
          <h3 className="contact-card__title">Send a message</h3>
          <form className="contact-form-grid" onSubmit={handleSubmit}>
            <label className="sr-only" htmlFor="cu-name">Your name</label>
            <input id="cu-name" name="name" type="text" placeholder="Your name" className="form-input" autoComplete="name" required />
            <label className="sr-only" htmlFor="cu-email">Your email</label>
            <input id="cu-email" name="email" type="email" placeholder="Your email" className="form-input" autoComplete="email" required />
            <label className="sr-only" htmlFor="cu-subject">Subject</label>
            <input id="cu-subject" name="subject" type="text" placeholder="Subject" className="form-input" required />
            <label className="sr-only" htmlFor="cu-message">Message</label>
            <textarea id="cu-message" name="message" placeholder="Your message" className="form-input contact-textarea" rows="4" required />
            <button type="submit" className="btn btn-purple btn-full">Send message</button>
            {opened && (
              <p className="contact-note" role="status">
                Your mail app should have opened with the message. If it didn't, write to {CONTACT_EMAIL}.
              </p>
            )}
          </form>
        </Card>
      </div>
    </section>
  );
};

export default ContactUs;
