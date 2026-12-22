const URL_INTERMEDIARIO = '/api/animal';

export async function identificarAnimalIA(blob) {
  const formulario = new FormData();
  formulario.append('images', blob, 'foto.jpg');

  let resposta;
  try {
    resposta = await fetch(URL_INTERMEDIARIO, { method: 'POST', body: formulario });
  } catch {
    throw new Error('Sem conexão com a IA de animais.');
  }

  const tipo = resposta.headers.get('content-type') || '';
  // Testando no Live Server a função não existe: o app usa a IA do celular
  if (!tipo.includes('json')) throw new Error('IA de animais indisponível neste endereço.');

  const dados = await resposta.json();
  if (!resposta.ok) throw new Error(dados.erro || `A IA de animais respondeu com erro ${resposta.status}.`);
  return dados;
}