
const URL_INTERMEDIARIO = '/api/plantnet';

// Envia a foto e devolve uma lista de espécies prováveis
export async function identificarPlanta(blob) {
  const formulario = new FormData();
  formulario.append('images', blob, 'foto.jpg');

  let resposta;
  try {
    resposta = await fetch(URL_INTERMEDIARIO, { method: 'POST', body: formulario });
  } catch {
    throw new Error('Sem conexão. Verifique a internet e tente de novo.');
  }

  // 404 do Pl@ntNet = nenhuma espécie encontrada (não é erro do app)
  if (resposta.status === 404) {
    const tipo = resposta.headers.get('content-type') || '';
    // Se a resposta não for JSON, a função nem existe (ex.: testando no Live Server)
    if (!tipo.includes('json')) {
      throw new Error('Identificação de plantas só funciona no site publicado no Netlify (ou com "netlify dev").');
    }
    return [];
  }
  if (resposta.status === 401 || resposta.status === 403) {
    throw new Error('Acesso ao Pl@ntNet recusado. Confira a chave e as origens no painel do Netlify.');
  }
  if (resposta.status === 429) throw new Error('Limite diário do Pl@ntNet atingido. Tente amanhã.');
  if (resposta.status === 413) throw new Error('Foto grande demais.');
  if (!resposta.ok) throw new Error(`O servidor respondeu com erro ${resposta.status}.`);

  const dados = await resposta.json();
  return (dados.results || []).map((r) => ({
    nomeCientifico: r.species?.scientificNameWithoutAuthor || '',
    nomesPopulares: r.species?.commonNames || [],
    familia: r.species?.family?.scientificNameWithoutAuthor || '',
    confianca: r.score || 0,
  }));
}