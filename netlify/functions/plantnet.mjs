
const URL_PLANTNET = 'https://my-api.plantnet.org/v2/identify/all';
const TAMANHO_MAXIMO = 4 * 1024 * 1024; // 4 MB por foto

// Resposta em JSON com o status informado
function responder(dados, status = 200) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

export default async (requisicao) => {
  // Só aceita envio de foto (POST)
  if (requisicao.method !== 'POST') {
    return responder({ erro: 'Método não permitido.' }, 405);
  }

  // Chave guardada no painel do Netlify
  const chave = process.env.PLANTNET_API_KEY;
  if (!chave) {
    return responder({ erro: 'Chave do Pl@ntNet não configurada no servidor.' }, 500);
  }

  // Só aceita pedidos vindos do próprio site (evita que outros sites usem sua cota)
  const origensPermitidas = (process.env.ORIGENS_PERMITIDAS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  const origem = requisicao.headers.get('origin') || '';
  if (origensPermitidas.length && !origensPermitidas.includes(origem)) {
    return responder({ erro: 'Origem não autorizada.' }, 403);
  }

  // Lê a foto enviada pelo app
  let foto;
  try {
    const formulario = await requisicao.formData();
    foto = formulario.get('images');
  } catch {
    return responder({ erro: 'Envio inválido.' }, 400);
  }
  if (!foto || typeof foto === 'string') return responder({ erro: 'Nenhuma foto enviada.' }, 400);
  if (foto.size > TAMANHO_MAXIMO) return responder({ erro: 'Foto grande demais.' }, 413);

  // Monta o pedido para o Pl@ntNet, agora com a chave
  const envio = new FormData();
  envio.append('organs', 'auto');
  envio.append('images', foto, 'foto.jpg');

  const parametros = new URLSearchParams({
    'api-key': chave,
    lang: 'pt',
    'nb-results': '4',
    'include-related-images': 'false',
  });

  try {
    const resposta = await fetch(`${URL_PLANTNET}?${parametros}`, { method: 'POST', body: envio });
    const corpo = await resposta.text();
    // Devolve ao app exatamente o que o Pl@ntNet respondeu (inclusive o status 404 de "não encontrado")
    return new Response(corpo, {
      status: resposta.status,
      headers: { 'content-type': resposta.headers.get('content-type') || 'application/json' },
    });
  } catch {
    return responder({ erro: 'Não foi possível falar com o Pl@ntNet.' }, 502);
  }
};

// Endereço da função dentro do site
export const config = { path: '/api/plantnet' };