const MODELOS = [
  process.env.IA_MODELO,
  'gemini-flash-latest',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-3-flash-preview',
].filter((m, i, lista) => m && lista.indexOf(m) === i);
const TAMANHO_MAXIMO = 4 * 1024 * 1024; // 4 MB por foto

const INSTRUCOES = `Você é um zoólogo especialista e trabalha para um aplicativo brasileiro.
Analise a foto e identifique o animal principal (mamíferos, aves, répteis, anfíbios, peixes, insetos, aracnídeos, moluscos, crustáceos ou qualquer outro).
Use os nomes populares usados no Brasil.
Se não houver nenhum animal, ou se o assunto principal for uma pessoa, responda com "e_animal": false.
Se for um cachorro ou gato, informe a raça mais provável como nome popular; se for sem raça definida, use "Cachorro sem raça definida (vira-lata)".
Se for um filhote, diga isso no nome popular (ex.: "Filhote de girafa").
Seja honesto na confiança: use valores baixos quando estiver em dúvida.
Responda SOMENTE com um JSON neste formato:
{
  "e_animal": true,
  "nome_popular": "nome popular em português do Brasil",
  "outros_nomes": ["outros nomes populares em português, se houver"],
  "nome_cientifico": "Gênero espécie",
  "grupo": "Mamífero, Ave, Réptil, Anfíbio, Peixe, Inseto, Aracnídeo...",
  "confianca": 0.0 a 1.0,
  "outras_possibilidades": [
    { "nome_popular": "...", "nome_cientifico": "...", "confianca": 0.0 a 1.0 }
  ]
}`;

// Resposta em JSON com o status informado
function responder(dados, status = 200) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

// Limpa os textos que vêm da IA (tamanho máximo, sem quebras estranhas)
const texto = (valor, max = 80) => (typeof valor === 'string' ? valor.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const numero = (valor) => Math.min(1, Math.max(0, Number(valor) || 0));

export default async (requisicao) => {
  if (requisicao.method !== 'POST') return responder({ erro: 'Método não permitido.' }, 405);

  const chave = process.env.GEMINI_API_KEY;
  if (!chave) return responder({ erro: 'Chave da IA de animais não configurada no servidor.' }, 500);

  // Só aceita pedidos vindos do próprio site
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
    foto = (await requisicao.formData()).get('images');
  } catch {
    return responder({ erro: 'Envio inválido.' }, 400);
  }
  if (!foto || typeof foto === 'string') return responder({ erro: 'Nenhuma foto enviada.' }, 400);
  if (foto.size > TAMANHO_MAXIMO) return responder({ erro: 'Foto grande demais.' }, 413);

  const base64 = Buffer.from(await foto.arrayBuffer()).toString('base64');

  // Pergunta à IA, tentando os modelos em ordem
  const corpo = JSON.stringify({
    contents: [
      {
        parts: [
          { text: INSTRUCOES },
          { inline_data: { mime_type: foto.type || 'image/jpeg', data: base64 } },
        ],
      },
    ],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
  });

  let resposta = null;
  let ultimoErro = '';
  for (const modelo of MODELOS) {
    try {
      resposta = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modelo}:generateContent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': chave },
        body: corpo,
      });
    } catch {
      return responder({ erro: 'Não foi possível falar com a IA de animais.' }, 502);
    }
    if (resposta.ok) break;

    // Guarda a mensagem do Google (sem a chave) para mostrar no app
    const textoErro = await resposta.text();
    let mensagem = textoErro;
    try { mensagem = JSON.parse(textoErro).error?.message || textoErro; } catch { /* texto puro */ }
    ultimoErro = `${modelo}: ${resposta.status} ${String(mensagem).slice(0, 160)}`;
    console.error('Gemini respondeu', ultimoErro);

    // Modelo inexistente/aposentado: tenta o próximo. Outros erros: para aqui.
    if (resposta.status !== 404) break;
  }

  if (!resposta?.ok) {
    if (resposta?.status === 429) return responder({ erro: 'Limite diário da IA de animais atingido.' }, 429);
    return responder({ erro: ultimoErro || 'Erro na IA de animais.' }, 502);
  }

  // Interpreta o JSON devolvido pela IA
  let ia;
  try {
    const dados = await resposta.json();
    const conteudo = dados.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    ia = JSON.parse(conteudo.replace(/^```(json)?|```$/g, '').trim());
  } catch {
    return responder({ erro: 'A IA de animais devolveu uma resposta inválida.' }, 502);
  }

  // Devolve só os campos esperados, já limpos
  return responder({
    e_animal: ia.e_animal === true,
    nome_popular: texto(ia.nome_popular),
    outros_nomes: (Array.isArray(ia.outros_nomes) ? ia.outros_nomes : []).map((n) => texto(n)).filter(Boolean).slice(0, 4),
    nome_cientifico: texto(ia.nome_cientifico),
    grupo: texto(ia.grupo, 40),
    confianca: numero(ia.confianca),
    outras_possibilidades: (Array.isArray(ia.outras_possibilidades) ? ia.outras_possibilidades : [])
      .slice(0, 3)
      .map((o) => ({
        nome_popular: texto(o?.nome_popular),
        nome_cientifico: texto(o?.nome_cientifico),
        confianca: numero(o?.confianca),
      }))
      .filter((o) => o.nome_popular),
  });
};

// Endereço da função dentro do site
export const config = { path: '/api/animal' };