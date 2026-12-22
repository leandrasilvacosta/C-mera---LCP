
const NOME_BANCO = 'lcp-db';
const VERSAO = 1;
const LOJA = 'fotos';

let conexao = null;

// Abre (ou cria) o banco uma única vez
function abrirBanco() {
  if (!conexao) {
    conexao = new Promise((resolver, rejeitar) => {
      const pedido = indexedDB.open(NOME_BANCO, VERSAO);
      pedido.onupgradeneeded = () => {
        const banco = pedido.result;
        if (!banco.objectStoreNames.contains(LOJA)) {
          banco.createObjectStore(LOJA, { keyPath: 'id', autoIncrement: true });
        }
      };
      pedido.onsuccess = () => resolver(pedido.result);
      pedido.onerror = () => rejeitar(pedido.error);
    });
  }
  return conexao;
}

// Executa uma operação e espera a transação terminar
async function operacao(modo, acao) {
  const banco = await abrirBanco();
  return new Promise((resolver, rejeitar) => {
    const transacao = banco.transaction(LOJA, modo);
    const pedido = acao(transacao.objectStore(LOJA));
    transacao.oncomplete = () => resolver(pedido?.result);
    transacao.onerror = () => rejeitar(transacao.error);
  });
}

// registro = { data, tipo, nome, subtitulo, confianca, resumo, link, descricao, imagem (Blob) }
export function salvarFoto(registro) {
  return operacao('readwrite', (loja) => loja.add(registro));
}

export async function listarFotos() {
  const fotos = (await operacao('readonly', (loja) => loja.getAll())) || [];
  return fotos.sort((a, b) => b.data.localeCompare(a.data)); // mais recentes primeiro
}

export function obterFoto(id) {
  return operacao('readonly', (loja) => loja.get(id));
}

export async function atualizarDescricao(id, descricao) {
  const registro = await obterFoto(id);
  if (!registro) return;
  registro.descricao = descricao;
  return operacao('readwrite', (loja) => loja.put(registro));
}

export function excluirFoto(id) {
  return operacao('readwrite', (loja) => loja.delete(id));
}

export function apagarTudo() {
  return operacao('readwrite', (loja) => loja.clear());
}