import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const { GITHUB_TOKEN, USUARIO } = process.env;
if (!GITHUB_TOKEN || !USUARIO) throw new Error('Defina GITHUB_TOKEN e USUARIO');

const config = JSON.parse(readFileSync('status.config.json', 'utf8'));

// privacy: PUBLIC fica fixo: nome ou linguagem de repo privado nunca entra no card
const consulta = `
query($login: String!, $cursor: String) {
  user(login: $login) {
    followers { totalCount }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar { totalContributions }
    }
    repositories(first: 100, after: $cursor, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        name
        stargazerCount
        languages(first: 20, orderBy: { field: SIZE, direction: DESC }) {
          edges { size node { name color } }
        }
      }
    }
  }
}`;

let usuario;
let cursor = null;
const repos = [];
do {
  const resposta = await fetch('https://api.github.com/graphql', {
    method: 'POST',
    headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, 'User-Agent': USUARIO },
    body: JSON.stringify({ query: consulta, variables: { login: USUARIO, cursor } }),
  });
  const corpo = await resposta.json();
  // falha o job em vez de commitar um card zerado
  if (!resposta.ok || corpo.errors || !corpo.data?.user) {
    throw new Error(`GraphQL ${resposta.status}: ${JSON.stringify(corpo.errors ?? corpo)}`);
  }
  usuario = corpo.data.user;
  repos.push(...usuario.repositories.nodes);
  const { hasNextPage, endCursor } = usuario.repositories.pageInfo;
  cursor = hasNextPage ? endCursor : null;
} while (cursor);

const contribuicoes = usuario.contributionsCollection;
const metricasDisponiveis = {
  contribuicoes: ['Contributions (last year)', contribuicoes.contributionCalendar.totalContributions],
  commits: ['Commits (last year)', contribuicoes.totalCommitContributions],
  prs: ['Pull requests (last year)', contribuicoes.totalPullRequestContributions],
  issues: ['Issues (last year)', contribuicoes.totalIssueContributions],
  repos: ['Public repositories', usuario.repositories.totalCount],
  estrelas: ['Stars received', repos.reduce((soma, r) => soma + r.stargazerCount, 0)],
  seguidores: ['Followers', usuario.followers.totalCount],
};

const escapar = (texto) => String(texto).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const texto = (x, y, conteudo, extra = '') => `<text x="${x}" y="${y}" ${extra}>${escapar(conteudo)}</text>`;

const largura = 480;
const partes = [texto(24, 38, config.titulo, 'font-size="20" font-weight="700"')];
let y = 70;

for (const chave of config.metricas) {
  if (!metricasDisponiveis[chave]) throw new Error(`Métrica desconhecida: ${chave}`);
  const [rotulo, valor] = metricasDisponiveis[chave];
  partes.push(texto(24, y, rotulo));
  partes.push(texto(largura - 24, y, valor.toLocaleString('en-US'), 'text-anchor="end" font-weight="700"'));
  y += 26;
}

if (config.linguagens.mostrar) {
  const tamanhos = new Map();
  for (const repo of repos) {
    if (config.linguagens.ignorarRepos.includes(repo.name)) continue;
    for (const { size, node } of repo.languages.edges) {
      if (config.linguagens.ignorar.includes(node.name)) continue;
      tamanhos.set(node.name, (tamanhos.get(node.name) ?? 0) + size);
    }
  }
  const maiores = [...tamanhos].sort((a, b) => b[1] - a[1]).slice(0, config.linguagens.max);
  // percentual relativo às linguagens exibidas, para a barra fechar em 100%
  const total = maiores.reduce((soma, [, tamanho]) => soma + tamanho, 0);

  if (total > 0) {
    y += 10;
    partes.push(texto(24, y, 'Top languages', 'font-weight="700"'));
    y += 14;
    const larguraBarra = largura - 48;
    let x = 24;
    maiores.forEach(([, tamanho], i) => {
      const fatia = (tamanho / total) * larguraBarra;
      partes.push(`<rect x="${x.toFixed(2)}" y="${y}" width="${fatia.toFixed(2)}" height="10" fill="#fff" fill-opacity="${(1 - i * (0.75 / maiores.length)).toFixed(2)}"/>`);
      x += fatia;
    });
    y += 34;
    maiores.forEach(([nome, tamanho], i) => {
      const colunaX = i % 2 === 0 ? 24 : largura / 2 + 12;
      const linhaY = y + Math.floor(i / 2) * 24;
      partes.push(`<circle cx="${colunaX + 5}" cy="${linhaY - 5}" r="5" fill="#fff" fill-opacity="${(1 - i * (0.75 / maiores.length)).toFixed(2)}"/>`);
      partes.push(texto(colunaX + 18, linhaY, `${nome} ${((tamanho / total) * 100).toFixed(1)}%`));
    });
    y += Math.ceil(maiores.length / 2) * 24;
  }
}

if (config.mostrarData) {
  y += 8;
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  partes.push(texto(largura - 24, y, `Updated ${hoje}`, 'text-anchor="end" font-size="11" fill-opacity="0.8"'));
  y += 4;
}

const altura = y + 12;
const [corInicial, corFinal] = config.cores;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${largura}" height="${altura}" viewBox="0 0 ${largura} ${altura}" role="img" aria-label="${escapar(config.titulo)}">
<defs><linearGradient id="fundo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${escapar(corInicial)}"/><stop offset="1" stop-color="${escapar(corFinal)}"/></linearGradient></defs>
<rect width="${largura}" height="${altura}" rx="12" fill="url(#fundo)"/>
<g fill="#fff" font-family="Segoe UI, Ubuntu, Helvetica, Arial, sans-serif" font-size="14">
${partes.join('\n')}
</g>
</svg>
`;

mkdirSync('data', { recursive: true });
writeFileSync('data/status.svg', svg);
console.log(`data/status.svg gerado (${repos.length} repositórios públicos lidos)`);
