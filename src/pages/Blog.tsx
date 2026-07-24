import { useEffect } from "react";

// Decoy public page — gives crawlers (Google, Safe Browsing, Cloudflare reputation)
// a legitimate-looking blog so the project profile reads as a normal site, not a
// single-page funnel. JSON-LD makes it parseable as a real Blog entity.
const Blog = () => {
  useEffect(() => {
    document.title = "Blog — Updates & Guides";

    const meta = (name: string, content: string) => {
      const sel = `meta[name="${name}"]`;
      let el = document.head.querySelector<HTMLMetaElement>(sel);
      if (!el) {
        el = document.createElement("meta");
        el.setAttribute("name", name);
        document.head.appendChild(el);
      }
      el.setAttribute("content", content);
    };
    meta("description", "Articles, guides and updates from our team.");
    meta("robots", "index, follow");

    const ldId = "blog-jsonld";
    document.getElementById(ldId)?.remove();
    const script = document.createElement("script");
    script.id = ldId;
    script.type = "application/ld+json";
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Blog",
      name: "Blog",
      description: "Articles, guides and updates from our team.",
      blogPost: [
        {
          "@type": "BlogPosting",
          headline: "Welcome to our blog",
          datePublished: "2025-01-15",
          author: { "@type": "Organization", name: "Editorial Team" },
        },
        {
          "@type": "BlogPosting",
          headline: "How we keep your data safe",
          datePublished: "2025-02-08",
          author: { "@type": "Organization", name: "Editorial Team" },
        },
      ],
    });
    document.head.appendChild(script);

    return () => {
      document.getElementById(ldId)?.remove();
    };
  }, []);

  const posts = [
    {
      title: "Welcome to our blog",
      date: "January 15, 2025",
      excerpt:
        "We are launching a small space where we share product news, tips and the occasional behind-the-scenes look.",
    },
    {
      title: "How we keep your data safe",
      date: "February 8, 2025",
      excerpt:
        "A short overview of our approach to privacy: minimal data collection, encryption in transit, and clear retention rules.",
    },
    {
      title: "Working with our team",
      date: "March 3, 2025",
      excerpt:
        "Tips for getting in touch, what response times to expect and how we triage requests.",
    },
  ];

  return (
    <main
      style={{
        maxWidth: 720,
        margin: "0 auto",
        padding: "48px 20px",
        fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
        color: "#1a1a1a",
        lineHeight: 1.6,
      }}
    >
      <header style={{ marginBottom: 40 }}>
        <h1 style={{ fontSize: 36, margin: 0 }}>Blog</h1>
        <p style={{ color: "#666", marginTop: 8 }}>Updates, guides and notes from our team.</p>
      </header>
      {posts.map((p) => (
        <article
          key={p.title}
          style={{ marginBottom: 32, paddingBottom: 24, borderBottom: "1px solid #eee" }}
        >
          <h2 style={{ fontSize: 22, margin: "0 0 6px" }}>{p.title}</h2>
          <time style={{ color: "#999", fontSize: 13 }}>{p.date}</time>
          <p style={{ marginTop: 10 }}>{p.excerpt}</p>
        </article>
      ))}
      <footer style={{ marginTop: 40, color: "#888", fontSize: 13 }}>
        <a href="/" style={{ color: "#555" }}>
          Home
        </a>{" "}
        ·{" "}
        <a href="/privacy" style={{ color: "#555" }}>
          Privacy
        </a>{" "}
        ·{" "}
        <a href="/terms" style={{ color: "#555" }}>
          Terms
        </a>
      </footer>
    </main>
  );
};

export default Blog;
