import fs from "node:fs";
import path from "node:path";
import { localPosts } from "./local-posts.js";

const API_URL = (import.meta.env.WORDPRESS_API_URL || "https://cms.petnutritionguide.com/wp-json/wp/v2").replace(/\/$/, "");
const HAS_WORDPRESS_API = Boolean(import.meta.env.WORDPRESS_API_URL);
const MARKDOWN_BLOG_DIR = path.join(process.cwd(), "src", "content", "blog");
const SAFE_POST_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

function hasSafePostSlug(post) {
  return typeof post?.slug === "string" && SAFE_POST_SLUG.test(post.slug);
}

function mergePosts(remotePosts = []) {
  const localPosts = getLocalPosts();
  const localSlugs = new Set(localPosts.map((post) => post.slug));
  const remoteOnlyPosts = remotePosts.filter((post) => hasSafePostSlug(post) && !localSlugs.has(post.slug));
  return [...localPosts, ...remoteOnlyPosts];
}

function getLocalPosts() {
  const postsBySlug = new Map();

  for (const post of [...getMarkdownPosts(), ...localPosts]) {
    if (!postsBySlug.has(post.slug)) {
      postsBySlug.set(post.slug, post);
    }
  }

  return [...postsBySlug.values()].sort((a, b) => new Date(b.date) - new Date(a.date));
}

function getMarkdownPosts() {
  if (!fs.existsSync(MARKDOWN_BLOG_DIR)) {
    return [];
  }

  return fs
    .readdirSync(MARKDOWN_BLOG_DIR)
    .filter((fileName) => fileName.endsWith(".md"))
    .map((fileName) => {
      const filePath = path.join(MARKDOWN_BLOG_DIR, fileName);
      return markdownToPost(filePath, fs.readFileSync(filePath, "utf8"));
    })
    .filter((post) => !post.draft && hasSafePostSlug(post));
}

function markdownToPost(filePath, raw) {
  const slug = path.basename(filePath, ".md");
  const { frontmatter, body } = parseFrontmatter(raw);
  const title = frontmatter.title || slug;
  const metaTitle = frontmatter.metaTitle || title;
  const description = frontmatter.description || "";
  const category = frontmatter.category || "반려동물 영양";
  const tags = Array.isArray(frontmatter.tags) ? frontmatter.tags : [];
  const thumbnail = frontmatter.thumbnail || "";

  return {
    id: `content-${slug}`,
    slug,
    draft: frontmatter.draft === true,
    date: `${frontmatter.pubDate || new Date().toISOString().slice(0, 10)}T00:00:00`,
    modified: `${frontmatter.updatedDate || frontmatter.pubDate || new Date().toISOString().slice(0, 10)}T00:00:00`,
    title: { rendered: title },
    metaTitle,
    excerpt: { rendered: description },
    content: { rendered: markdownToHtml(body) },
    _embedded: {
      "wp:featuredmedia": thumbnail.startsWith("/")
        ? [{ source_url: thumbnail, alt_text: title }]
        : [],
      "wp:term": [[{ name: category }], tags.map((name) => ({ name }))],
    },
  };
}

function parseFrontmatter(raw = "") {
  const match = String(raw).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: raw };
  }

  const frontmatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    frontmatter[key] = parseYamlValue(value);
  }

  return { frontmatter, body: match[2] };
}

function parseYamlValue(value) {
  if (value === "true") return true;
  if (value === "false") return false;

  if (value.startsWith("[") && value.endsWith("]")) {
    const inner = value.slice(1, -1).trim();
    if (!inner) return [];
    return inner
      .split(",")
      .map((item) => item.trim().replace(/^["']|["']$/g, ""))
      .filter(Boolean);
  }

  return value.replace(/^["']|["']$/g, "");
}

function escapeHtml(value = "") {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function inlineMarkdown(value = "") {
  return escapeHtml(value)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => `<a href="${normalizeInternalHref(href)}">${label}</a>`);
}

function normalizeInternalHref(value = "") {
  const href = String(value).trim();
  const match = href.match(/^(\/[^?#]*)([?#].*)?$/);

  if (!match || href.startsWith("//")) return href;

  const pathname = match[1];
  const suffix = match[2] || "";

  if (pathname === "/" || pathname.endsWith("/") || /\.[a-z0-9]+$/i.test(pathname)) {
    return href;
  }

  return `${pathname}/${suffix}`;
}

function splitMarkdownTableRow(line = "") {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) {
    return null;
  }

  return trimmed.slice(1, -1).split("|").map((cell) => cell.trim());
}

function isMarkdownTableSeparator(line = "") {
  const cells = splitMarkdownTableRow(line);
  return Boolean(cells?.length) && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function markdownToHtml(markdown = "") {
  const lines = String(markdown).split(/\r?\n/);
  const html = [];
  let paragraph = [];
  let listOpen = false;
  let inCode = false;
  let codeLines = [];

  const closeParagraph = () => {
    if (paragraph.length > 0) {
      html.push(`<p>${inlineMarkdown(paragraph.join(" "))}</p>`);
      paragraph = [];
    }
  };

  const closeList = () => {
    if (listOpen) {
      html.push("</ul>");
      listOpen = false;
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    if (line.startsWith("```") || line.startsWith("~~~")) {
      closeParagraph();
      closeList();
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!line.trim()) {
      closeParagraph();
      closeList();
      continue;
    }

    const tableHeader = splitMarkdownTableRow(line);
    if (tableHeader && index + 1 < lines.length && isMarkdownTableSeparator(lines[index + 1])) {
      closeParagraph();
      closeList();

      const rows = [];
      index += 2;

      while (index < lines.length) {
        const row = splitMarkdownTableRow(lines[index]);
        if (!row) {
          index -= 1;
          break;
        }

        rows.push(row);
        index += 1;
      }

      html.push(
        `<table><thead><tr>${tableHeader.map((cell) => `<th>${inlineMarkdown(cell)}</th>`).join("")}</tr></thead>${
          rows.length
            ? `<tbody>${rows.map((row) => `<tr>${row.map((cell) => `<td>${inlineMarkdown(cell)}</td>`).join("")}</tr>`).join("")}</tbody>`
            : ""
        }</table>`,
      );
      continue;
    }

    const heading = line.match(/^(#{2,4})\s+(.+)$/);
    if (heading) {
      closeParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const image = line.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (image) {
      closeParagraph();
      closeList();
      html.push(`<img src="${escapeHtml(image[2])}" alt="${escapeHtml(image[1])}" loading="lazy" />`);
      continue;
    }

    const numbered = line.match(/^(\d+)\.\s+(.+)$/);
    if (numbered) {
      closeParagraph();
      closeList();
      const items = [numbered[2]];
      while (index + 1 < lines.length) {
        const next = lines[index + 1].match(/^\d+\.\s+(.+)$/);
        if (!next) break;
        items.push(next[1]);
        index += 1;
      }
      html.push(`<ol start="${numbered[1]}">${items.map(text => `<li>${inlineMarkdown(text)}</li>`).join("")}</ol>`);
      continue;
    }

    const listItem = line.match(/^\s*[-*]\s+(.+)$/);
    const checkboxItem = line.match(/^\s*-\s+\[[ xX]\]\s+(.+)$/);
    if (listItem || checkboxItem) {
      closeParagraph();
      if (!listOpen) {
        html.push("<ul>");
        listOpen = true;
      }
      html.push(`<li>${inlineMarkdown((checkboxItem || listItem)[1])}</li>`);
      continue;
    }

    if (line.startsWith("> ")) {
      closeParagraph();
      closeList();

      const quoteLines = [];
      while (index < lines.length && lines[index].startsWith("> ")) {
        quoteLines.push(lines[index].slice(2));
        index += 1;
      }
      index -= 1;

      html.push(`<blockquote>${quoteLines.map((quoteLine) => inlineMarkdown(quoteLine)).join("<br />")}</blockquote>`);
      continue;
    }

    paragraph.push(line.trim());
  }

  closeParagraph();
  closeList();

  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }

  return html.join("\n");
}

async function fetchJson(path) {
  try {
    const response = await fetch(`${API_URL}${path}`);

    if (!response.ok) {
      console.warn(`[WordPress] 요청 실패: ${response.status} ${response.statusText} (${path})`);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.warn(`[WordPress] API에 연결할 수 없습니다. .env의 WORDPRESS_API_URL을 확인하세요. (${path})`, error?.message || error);
    return null;
  }
}

export async function getPosts({ perPage = 12 } = {}) {
  if (!HAS_WORDPRESS_API) {
    return getLocalPosts().slice(0, perPage);
  }

  const posts = await fetchJson(`/posts?_embed&per_page=${perPage}`);
  return mergePosts(Array.isArray(posts) ? posts : []).slice(0, perPage);
}

export async function getAllPosts() {
  if (!HAS_WORDPRESS_API) {
    return getLocalPosts();
  }

  const remotePosts = [];
  const perPage = 100;

  for (let page = 1; page <= 100; page += 1) {
    const posts = await fetchJson(`/posts?_embed&per_page=${perPage}&page=${page}`);

    if (!Array.isArray(posts) || posts.length === 0) {
      break;
    }

    remotePosts.push(...posts);

    if (posts.length < perPage) {
      break;
    }
  }

  return mergePosts(remotePosts);
}

export async function getPostBySlug(slug) {
  const localPost = getLocalPosts().find((post) => post.slug === slug);
  if (localPost) {
    return localPost;
  }

  if (!HAS_WORDPRESS_API) {
    return null;
  }

  const posts = await fetchJson(`/posts?slug=${encodeURIComponent(slug)}&_embed`);
  return Array.isArray(posts) && posts.length > 0 ? posts[0] : null;
}

export async function getCategories() {
  const categories = await fetchJson("/categories");
  return Array.isArray(categories) ? categories : [];
}

export async function getTags() {
  const tags = await fetchJson("/tags");
  return Array.isArray(tags) ? tags : [];
}

export function getFeaturedImage(post) {
  const media = post?._embedded?.["wp:featuredmedia"]?.[0];
  if (!media?.source_url) {
    return null;
  }

  return {
    url: media.source_url,
    alt: media.alt_text || stripHtml(post?.title?.rendered || ""),
  };
}

export function getPostCategories(post) {
  const terms = post?._embedded?.["wp:term"]?.[0] || [];
  const names = {
    "dog-nutrition": "강아지 영양",
    "cat-nutrition": "고양이 영양",
    "pet-nutrition": "반려동물 영양",
  };
  return [...new Set(terms.map((term) => names[term.name] || term.name).filter(Boolean))];
}

export function getPostTags(post) {
  const terms = post?._embedded?.["wp:term"]?.[1] || [];
  return terms.map((term) => term.name).filter(Boolean);
}

export function stripHtml(html = "") {
  return String(html)
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#8217;/g, "'")
    .replace(/&#8220;|&#8221;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

export function sanitizeHtml(html = "") {
  return String(html)
    .replace(/<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi, "")
    .replace(/<style\b[^<]*(?:(?!<\/style>)<[^<]*)*<\/style>/gi, "")
    .replace(/<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi, "")
    .replace(/<\/?(object|embed|link|meta)[^>]*>/gi, "")
    .replace(/\son\w+="[^"]*"/gi, "")
    .replace(/\son\w+='[^']*'/gi, "")
    .replace(/\s(href|src)=["']javascript:[^"']*["']/gi, "")
    .replace(/\shref=(["'])(\/(?!\/)[^"']*)\1/gi, (_match, quote, href) => ` href=${quote}${normalizeInternalHref(href)}${quote}`);
}

export function formatDate(dateString) {
  if (!dateString) {
    return "";
  }

  return new Intl.DateTimeFormat("ko-KR", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(dateString));
}
