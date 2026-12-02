import { ArrowRight, Globe2, Layers3, ShieldCheck, Zap } from "lucide-react";

const features = [
  { icon: Globe2, title: "Website addresses", text: "Explore centrally managed .pages.dev addresses and external domain options." },
  { icon: Layers3, title: "Website launch", text: "Connect a GitHub repository or upload your website to get it online." },
  { icon: Zap, title: "Managed hosting", text: "Manage deployments, connected domains and hosting subscriptions in one place." },
  { icon: ShieldCheck, title: "One workspace", text: "Keep projects, billing and website management together." },
];

export default function App() {
  return (
    <main className="site-shell">
      <nav className="nav container">
        <a className="brand" href="/" aria-label="DEVPAGES home"><span className="brand-mark">D</span><span>DEV<span className="brand-accent">PAGES</span></span></a>
        <div className="nav-links"><a href="#addresses">Addresses</a><a href="#launch">Website launch</a><a href="#hosting">Hosting</a></div>
        <div className="nav-actions"><a className="login-link" href="#login">Log in</a><a className="button button-small" href="#signup">Get started <ArrowRight size={15}/></a></div>
      </nav>

      <section className="hero container">
        <div className="hero-copy">
          <div className="eyebrow"><span className="pulse"/> DOMAIN & WEBSITE LAUNCH</div>
          <h1>Your next idea<br/>deserves a <span>place online.</span></h1>
          <p className="hero-text">Discover a website address, launch your project and manage your hosting — all from one workspace.</p>
          <div className="hero-actions"><a className="button" href="#addresses">Explore addresses <ArrowRight size={17}/></a><a className="button button-ghost" href="#launch">How it works</a></div>
          <div className="hero-note"><span className="note-line"/> Built for creators, businesses and developers.</div>
        </div>
        <div className="hero-visual" aria-label="Abstract website launch illustration">
          <div className="orbit orbit-one"/><div className="orbit orbit-two"/>
          <div className="launch-card"><div className="card-top"><span/><span/><span/><i>DEVPAGES / LAUNCH</i></div><div className="terminal-line muted">INITIALIZING PROJECT...</div><div className="terminal-line"><b>✓</b> ADDRESS RESERVED</div><div className="terminal-line"><b>✓</b> DEPLOYMENT READY</div><div className="terminal-url"><span>https://</span>yourproject.pages.dev</div><div className="progress"><span/></div><div className="card-foot"><span>PROJECT STATUS</span><strong><i/> READY TO LAUNCH</strong></div></div>
          <div className="float-tag tag-top">01 / DISCOVER</div><div className="float-tag tag-bottom">02 / LAUNCH</div>
        </div>
      </section>

      <section className="trust-strip"><div className="container trust-inner"><span>ONE WORKSPACE</span><span>DOMAIN DISCOVERY</span><span>WEBSITE DEPLOYMENT</span><span>HOSTING MANAGEMENT</span></div></section>

      <section className="section container" id="addresses">
        <div className="section-heading"><div><div className="eyebrow">THE DEVPAGES WORKSPACE</div><h2>Everything you need<br/>to get <span>online.</span></h2></div><p>From finding an address to managing a live website, the essentials stay connected.</p></div>
        <div className="feature-grid">{features.map(({icon: Icon,title,text},i)=><article className="feature-card" key={title}><div className="feature-index">0{i+1}</div><div className="feature-icon"><Icon size={21}/></div><h3>{title}</h3><p>{text}</p><a href="#launch" aria-label={`Learn about ${title}`}>Explore <ArrowRight size={15}/></a></article>)}</div>
      </section>

      <section className="launch-band" id="launch"><div className="container launch-inner"><div><div className="eyebrow">FROM IDEA TO LIVE WEBSITE</div><h2>A clearer way<br/>to <span>launch online.</span></h2></div><p>Bring your existing website or start with your files. DEVPAGES is being built to make the journey from project to published website straightforward.</p><a className="button" href="#signup">Start your project <ArrowRight size={17}/></a></div></section>

      <section className="section container hosting-section" id="hosting"><div className="hosting-copy"><div className="eyebrow">MANAGED HOSTING</div><h2>Your website.<br/><span>Your control.</span></h2><p>Manage deployments, domains and hosting subscriptions through one customer dashboard. Monthly and annual plans will be available.</p><a className="text-link" href="#signup">Discover managed hosting <ArrowRight size={16}/></a></div><div className="hosting-panel"><div className="panel-label">WORKSPACE PREVIEW</div><div className="panel-row"><span>Website status</span><strong className="status"><i/> Ready</strong></div><div className="panel-row"><span>Deployment</span><strong>Cloudflare Pages</strong></div><div className="panel-row"><span>Address</span><strong>yourproject.pages.dev</strong></div><div className="panel-row"><span>Billing options</span><strong>Monthly / Annual</strong></div><div className="panel-footer">A unified view of your online projects.</div></div></section>

      <footer className="footer"><div className="container footer-inner"><a className="brand" href="/"><span className="brand-mark">D</span><span>DEV<span className="brand-accent">PAGES</span></span></a><span>Domain & Website Launch</span><span>© {new Date().getFullYear()} DEVPAGES</span></div></footer>
    </main>
  );
}
