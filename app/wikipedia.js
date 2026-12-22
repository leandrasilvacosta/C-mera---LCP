
const URL_RESUMO_PT = 'https://pt.wikipedia.org/api/rest_v1/page/summary/';
const URL_API_EN = 'https://en.wikipedia.org/w/api.php';

// Busca o resumo de um artigo da Wikipédia em português
async function resumoPt(titulo) {
  try {
    const resposta = await fetch(URL_RESUMO_PT + encodeURIComponent(titulo.replace(/ /g, '_')));
    if (!resposta.ok) return null;
    const dados = await resposta.json();
    if (dados.type !== 'standard' || !dados.extract) return null;
    return {
      titulo: dados.title,
      texto: dados.extract,
      link: dados.content_urls?.mobile?.page || dados.content_urls?.desktop?.page || '',
    };
  } catch {
    return null; // sem resumo não impede o resultado
  }
}

// Plantas: o nome científico costuma ter artigo direto em português
export function resumoPlanta(nomeCientifico) {
  return nomeCientifico ? resumoPt(nomeCientifico) : null;
}

// Animais: o modelo dá o nome em inglês, então achamos o artigo equivalente em português
export async function resumoAnimal(nomeIngles) {
  try {
    const parametros = new URLSearchParams({
      action: 'query',
      format: 'json',
      origin: '*',
      redirects: '1',
      prop: 'langlinks',
      lllang: 'pt',
      titles: nomeIngles,
    });
    const resposta = await fetch(`${URL_API_EN}?${parametros}`);
    const dados = await resposta.json();
    const paginas = Object.values(dados.query?.pages || {});
    const tituloPt = paginas[0]?.langlinks?.[0]?.['*'];
    return tituloPt ? resumoPt(tituloPt) : null;
  } catch {
    return null;
  }
}