const API_PT = 'https://pt.wikipedia.org/w/api.php';
const API_EN = 'https://en.wikipedia.org/w/api.php';

// Seções da Wikipédia que interessam em cada caso
const SECOES_USOS = /^(usos?|utiliza|utilidade|aplica|propriedades|uso medicinal|medicin|culin|gastronom|import[aâ]ncia|cultivo|ornament|economia|comest)/i;
const SECOES_ANIMAL = /^(habitat|distribui|comportamento|alimenta|dieta|ecologia|h[aá]bitos)/i;

// Frases do texto que falam de uso (quando o artigo não tem uma seção própria)
const FRASES_USO = /(usad[ao]s?|utilizad[ao]s?|empregad[ao]s?|cultivad[ao]s?|medicinal|comest[ií]ve|ornamental|culin[aá]ri|ch[aá]s?\b|tempero|aliment)/i;

// ---------- Utilidades ----------
async function consultar(api, parametros) {
  const busca = new URLSearchParams({ format: 'json', origin: '*', ...parametros });
  const resposta = await fetch(`${api}?${busca}`);
  if (!resposta.ok) throw new Error('Wikipédia indisponível');
  return resposta.json();
}

const primeiraPagina = (dados) => Object.values(dados.query?.pages || {})[0];

// Corta o texto num ponto final, sem ultrapassar o limite
function resumir(texto, maximo = 600) {
  const limpo = texto.replace(/\s+/g, ' ').trim();
  if (limpo.length <= maximo) return limpo;
  const corte = limpo.slice(0, maximo);
  const ponto = corte.lastIndexOf('. ');
  return ponto > 150 ? corte.slice(0, ponto + 1) : corte + '…';
}

// Divide o texto do artigo em introdução e seções (== Título ==)
function separarSecoes(texto) {
  const partes = texto.split(/\n*={2,}\s*(.+?)\s*={2,}\n*/);
  const secoes = [];
  for (let i = 1; i < partes.length; i += 2) {
    secoes.push({ titulo: partes[i], corpo: (partes[i + 1] || '').trim() });
  }
  return { introducao: (partes[0] || '').trim(), secoes };
}

// Junta o conteúdo das seções que combinam com o padrão
function textoDasSecoes(secoes, padrao) {
  return secoes
    .filter((s) => padrao.test(s.titulo) && s.corpo)
    .slice(0, 2)
    .map((s) => s.corpo)
    .join(' ');
}

// Procura até 3 frases que falem de uso da planta
function frasesSobreUso(texto) {
  const frases = texto.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/);
  return frases.filter((f) => FRASES_USO.test(f)).slice(0, 3).join(' ');
}

// ---------- Nome popular ----------
// Nome científico tem duas palavras latinas, sem acento e sem hífen (ex.: "Aloe vera", "Panthera leo")
function pareceNomeCientifico(titulo) {
  return /^[A-Z][a-z]+ [a-z]+$/.test(titulo);
}

// Tira o nome popular do artigo: "A babosa (Aloe vera) é..." → "Babosa"
function extrairNomePopular(introducao, titulo) {
  const achado = introducao.match(/^\s*(?:O|A|Os|As)\s+([^(,.;:]{2,40}?)\s*[(,]/);
  if (achado && !pareceNomeCientifico(achado[1].trim())) {
    const nome = achado[1].trim();
    return nome.charAt(0).toUpperCase() + nome.slice(1);
  }
  const semParenteses = titulo.replace(/\s*\(.*\)$/, '');
  return pareceNomeCientifico(semParenteses) ? null : semParenteses;
}

// ---------- Busca do artigo ----------
// Tenta cada termo pelo título exato; se nada der certo, usa a busca da Wikipédia
async function acharTituloPt(termos) {
  const validos = [...new Set(termos.filter(Boolean))];

  for (const termo of validos) {
    const dados = await consultar(API_PT, { action: 'query', redirects: '1', prop: 'pageprops', titles: termo });
    const pagina = primeiraPagina(dados);
    if (pagina?.pageid && pagina.pageprops?.disambiguation === undefined) return pagina.title;
  }

  for (const termo of validos) {
    const dados = await consultar(API_PT, { action: 'query', list: 'search', srsearch: termo, srlimit: '1' });
    const titulo = dados.query?.search?.[0]?.title;
    if (titulo) return titulo;
  }
  return null;
}

// Lê o texto completo do artigo
async function lerArtigo(titulo) {
  const dados = await consultar(API_PT, {
    action: 'query',
    prop: 'extracts|info|pageprops',
    explaintext: '1',
    exsectionformat: 'wiki',
    inprop: 'url',
    redirects: '1',
    titles: titulo,
  });
  const pagina = primeiraPagina(dados);
  if (!pagina?.pageid || pagina.pageprops?.disambiguation !== undefined) return null;
  return { titulo: pagina.title, texto: pagina.extract || '', link: pagina.fullurl || '' };
}

// ---------- Plantas e flores ----------
// Retorna { titulo, texto, extraRotulo, extraTexto, link } ou null
export async function infoPlanta(nomeCientifico, nomesPopulares = []) {
  try {
    const titulo = await acharTituloPt([nomeCientifico, ...nomesPopulares.slice(0, 2)]);
    if (!titulo) return null;

    const artigo = await lerArtigo(titulo);
    if (!artigo) return null;

    const { introducao, secoes } = separarSecoes(artigo.texto);
    const usos = textoDasSecoes(secoes, SECOES_USOS) || frasesSobreUso(artigo.texto);

    return {
      titulo: artigo.titulo,
      texto: resumir(introducao),
      nomePopular: extrairNomePopular(introducao, artigo.titulo),
      extraRotulo: 'Para que serve',
      extraTexto: usos ? resumir(usos, 500) : '',
      link: artigo.link,
    };
  } catch {
    return null; // sem descrição não impede o resultado
  }
}

// ---------- Animais ----------
// O modelo dá o nome em inglês da raça/espécie: achamos o artigo equivalente em português.
// Se não existir (ou a raça for incerta), usa o artigo do grupo (ex.: "Cão").
// O resultado traz doGrupo: true quando a descrição é do grupo, não da raça.
export async function infoAnimal(nomeIngles, artigoGrupo) {
  try {
    let tituloPt = null;
    if (nomeIngles) {
      const dados = await consultar(API_EN, {
        action: 'query',
        redirects: '1',
        prop: 'langlinks',
        lllang: 'pt',
        titles: nomeIngles,
      });
      tituloPt = primeiraPagina(dados)?.langlinks?.[0]?.['*'] || null;
    }

    const doGrupo = !tituloPt;
    const titulo = tituloPt || artigoGrupo;
    if (!titulo) return null;

    const artigo = await lerArtigo(titulo);
    if (!artigo) return null;

    const { introducao, secoes } = separarSecoes(artigo.texto);
    const habitat = textoDasSecoes(secoes, SECOES_ANIMAL);

    return {
      titulo: artigo.titulo,
      texto: resumir(introducao),
      nomePopular: extrairNomePopular(introducao, artigo.titulo),
      extraRotulo: 'Habitat e comportamento',
      extraTexto: habitat ? resumir(habitat, 500) : '',
      link: artigo.link,
      doGrupo,
    };
  } catch {
    return null;
  }
}

// ---------- Busca genérica por nome (usada pela IA de animais) ----------
// nomes: lista de tentativas, ex.: ["Giraffa camelopardalis", "Girafa"]
export async function infoPorNomes(nomes, tipo = 'animal') {
  try {
    const titulo = await acharTituloPt(nomes);
    if (!titulo) return null;

    const artigo = await lerArtigo(titulo);
    if (!artigo) return null;

    const { introducao, secoes } = separarSecoes(artigo.texto);
    const ehAnimal = tipo === 'animal';
    const extra = ehAnimal
      ? textoDasSecoes(secoes, SECOES_ANIMAL)
      : textoDasSecoes(secoes, SECOES_USOS) || frasesSobreUso(artigo.texto);

    return {
      titulo: artigo.titulo,
      texto: resumir(introducao),
      nomePopular: extrairNomePopular(introducao, artigo.titulo),
      extraRotulo: ehAnimal ? 'Habitat e comportamento' : 'Para que serve',
      extraTexto: extra ? resumir(extra, 500) : '',
      link: artigo.link,
    };
  } catch {
    return null;
  }
}