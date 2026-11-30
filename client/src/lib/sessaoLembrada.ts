/**
 * Marca, sem nenhum dado da pessoa, de que este navegador tem sessão aberta. Com ela o main.tsx decide,
 * sem baixar o Firebase, se a raiz do site mostra a apresentação (visitante) ou o feed (quem já entrou).
 */
const CHAVE = 'licitaradar:sessao-aberta'

export function lembrarSessao(aberta: boolean) {
  try {
    if (aberta) localStorage.setItem(CHAVE, '1')
    else localStorage.removeItem(CHAVE)
  } catch {
    // Sem localStorage (modo privado restrito), a raiz abre a apresentação e o "Entrar" leva ao feed.
  }
}

export function temSessaoLembrada() {
  try {
    return localStorage.getItem(CHAVE) === '1'
  } catch {
    return false
  }
}
