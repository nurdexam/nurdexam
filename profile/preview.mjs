import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const cardsDir = path.join(__dirname, "cards");
const config = JSON.parse(await fs.readFile(path.join(__dirname, "config.json"), "utf8"));

// 1. Validate every generated SVG
const files = await fs.readdir(cardsDir);
const svgs = files.filter((f) => f.endsWith(".svg"));
for (const file of svgs) {
  const content = await fs.readFile(path.join(cardsDir, file), "utf8");
  if (!content.startsWith("<?xml") || !content.includes("<svg") || !content.trim().endsWith("</svg>")) {
    throw new Error(`Invalid SVG structure detected in ${file}`);
  }
}
console.log(`Validated ${svgs.length} SVG cards successfully.`);

// 2. Build HTML preview matching GitHub's 896px README layout
const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <title>${config.name} (@${config.username}) — GitHub README Preview</title>
  <style>
    :root { --bg: #ffffff; --canvas: #f6f8fa; --border: #d0d7de; --txt: #1f2328; }
    body.dark { --bg: #0d1117; --canvas: #010409; --border: #30363d; --txt: #e6edf3; }
    body {
      margin: 0; padding: 24px; background: var(--canvas); color: var(--txt);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
      transition: background 0.2s;
    }
    .toolbar {
      max-width: 896px; margin: 0 auto 16px; display: flex; justify-content: space-between; align-items: center;
    }
    button {
      padding: 8px 16px; border-radius: 6px; border: 1px solid var(--border);
      background: var(--bg); color: var(--txt); cursor: pointer; font-weight: 600;
    }
    .readme-box {
      max-width: 896px; margin: 0 auto; background: var(--bg); border: 1px solid var(--border);
      border-radius: 6px; padding: 32px; box-sizing: border-box;
    }
    .row { text-align: center; margin-bottom: 12px; }
    .row img { vertical-align: middle; }
    .w100 { width: 100%; }
    .w49 { width: 49%; }
    .w23 { width: 23%; }
  </style>
</head>
<body>
  <div class="toolbar">
    <strong>GitHub README Preview (896px container)</strong>
    <button onclick="toggleTheme()">Switch Light / Dark Mode</button>
  </div>
  <div class="readme-box" id="box"></div>
  <script>
    let mode = 'light';
    const projects = ${JSON.stringify(config.projects)};
    const links = ${JSON.stringify(config.links)};

    function render() {
      const box = document.getElementById('box');
      let pHtml = '';
      for (let i = 0; i < projects.length; i += 2) {
        pHtml += '<div class="row">';
        pHtml += '<a href="' + projects[i].link + '"><img class="w49" src="/profile/cards/project-' + (i+1) + '-' + mode + '.svg"></a> ';
        if (projects[i+1]) {
          pHtml += '<a href="' + projects[i+1].link + '"><img class="w49" src="/profile/cards/project-' + (i+2) + '-' + mode + '.svg"></a>';
        }
        pHtml += '</div>';
      }
      const lHtml = Object.entries(links).map(([k, u]) =>
        '<a href="' + u + '"><img class="w23" src="/profile/cards/link-' + k + '-' + mode + '.svg"></a>'
      ).join(' ');

      box.innerHTML =
        '<div class="row"><img class="w100" src="/profile/cards/header-' + mode + '.svg"></div>' +
        '<div class="row"><img class="w100" src="/profile/cards/about-' + mode + '.svg"></div>' +
        '<div class="row"><img class="w100" src="/profile/cards/stack-' + mode + '.svg"></div>' +
        '<div class="row"><img class="w49" src="/profile/cards/stats-' + mode + '.svg"> <img class="w49" src="/profile/cards/languages-' + mode + '.svg"></div>' +
        '<div class="row"><img class="w100" src="/profile/cards/streak-' + mode + '.svg"></div>' +
        '<div class="row"><img class="w100" src="/profile/cards/projects-header-' + mode + '.svg"></div>' +
        pHtml +
        '<div class="row">' + lHtml + '</div>' +
        '<div class="row"><img class="w100" src="/profile/cards/footer-' + mode + '.svg"></div>';
    }
    function toggleTheme() {
      mode = mode === 'light' ? 'dark' : 'light';
      document.body.classList.toggle('dark', mode === 'dark');
      render();
    }
    render();
  </script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  if (req.url === "/" || req.url === "/index.html") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  if (req.url.startsWith("/profile/cards/") && req.url.endsWith(".svg")) {
    const filePath = path.join(rootDir, req.url);
    try {
      const svg = await fs.readFile(filePath);
      res.writeHead(200, { "Content-Type": "image/svg+xml" });
      res.end(svg);
      return;
    } catch {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
  }
  res.writeHead(404);
  res.end("Not found");
});

const PORT = 4321;
server.listen(PORT, () => {
  console.log(`Preview server running at http://localhost:${PORT}`);
});