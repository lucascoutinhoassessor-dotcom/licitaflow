import { useEffect, useState } from 'react'

// O leitor com ferramentas é opcional e fica reservado a telas com uso de mouse.
const CONSULTA = '(min-width: 1024px) and (hover: hover) and (pointer: fine)'
export function useLeitorPdfComputador() {
  const [permitido, setPermitido] = useState(() => window.matchMedia(CONSULTA).matches)
  useEffect(() => {
    const media = window.matchMedia(CONSULTA)
    const atualizar = () => setPermitido(media.matches)
    atualizar()
    media.addEventListener('change', atualizar)
    return () => media.removeEventListener('change', atualizar)
  }, [])
  return permitido
}
