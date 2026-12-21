import { useEffect, useId, useState } from 'react'
import { Button, Campo, Input, Textarea } from '@/components/ui'
import { consultarPerfilGrupo, editarPerfilGrupo, type CampoPerfilGrupo, type PerfilGrupoWhatsapp } from '@/lib/whatsappPerfilGrupo'

type Props={org:string;grupo:string;aoSalvarNome?:()=>void}
const mensagem=(e:unknown)=>e instanceof Error?e.message:'Não foi possível consultar o grupo.'

export default function EditorPerfilGrupoWhatsapp({org,grupo,aoSalvarNome}:Props){
  const id=useId()
  const [aberto,setAberto]=useState(false),[reler,setReler]=useState(0)
  const [perfil,setPerfil]=useState<PerfilGrupoWhatsapp>()
  const [nome,setNome]=useState(''),[descricao,setDescricao]=useState(''),[logo,setLogo]=useState<File>()
  const [erro,setErro]=useState(''),[ok,setOk]=useState(''),[ocupado,setOcupado]=useState<CampoPerfilGrupo>()
  useEffect(()=>{
    if(!aberto)return
    const c=new AbortController()
    void consultarPerfilGrupo(org,grupo,c.signal).then(p=>{
      if(c.signal.aborted)return
      setPerfil(p);setNome(p.nome);setDescricao(p.descricao);setErro('')
    }).catch(e=>{if(!c.signal.aborted)setErro(mensagem(e))})
    return ()=>c.abort()
  },[aberto,org,grupo,reler])
  const alternar=()=>{
    if(aberto){setPerfil(undefined);setLogo(undefined);setErro('');setOk('')}
    setAberto(!aberto)
  }
  const salvar=async(campo:CampoPerfilGrupo)=>{
    setErro('');setOk('');setOcupado(campo)
    try {
      let valor=campo==='nome'?nome:descricao
      if(campo==='logo'){
        if(!logo||logo.size>256*1024||!['image/png','image/jpeg'].includes(logo.type))throw Error('Escolha um PNG ou JPEG de até 256 KB.')
        let dados=''
        for(const b of new Uint8Array(await logo.arrayBuffer()))dados+=String.fromCharCode(b)
        valor=btoa(dados)
      }
      const r=await editarPerfilGrupo(org,grupo,campo,valor)
      if(campo==='nome'){setPerfil(p=>p?{...p,nome:valor.trim()}:p);aoSalvarNome?.()}
      if(campo==='descricao')setPerfil(p=>p?{...p,descricao:valor.trim()}:p)
      if(campo==='logo'){setPerfil(p=>p?{...p,temLogo:true}:p);setLogo(undefined)}
      setOk(campo==='nome'&&r.espelho===false?'Nome confirmado no WhatsApp; a lista do Master ainda não confirmou o novo nome.':'Alteração confirmada no WhatsApp.')
    }catch(e){setErro(mensagem(e))}finally{setOcupado(undefined)}
  }
  return <div className="min-w-0 space-y-2">
    <Button type="button" variante="contorno" tamanho="sm" aria-expanded={aberto} aria-controls={id} disabled={!!ocupado} onClick={alternar}>{aberto?'Fechar edição':'Editar perfil do grupo'}</Button>
    {aberto&&<div id={id} className="space-y-2 rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">Altera o perfil deste grupo existente no WhatsApp. Não envia mensagens nem muda o conteúdo automático.</p>
      {!perfil&&!erro&&<p role="status">Consultando o grupo…</p>}
      {erro&&<p role="alert">{erro}</p>}
      {ok&&<p role="status">{ok}</p>}
      {!perfil&&erro&&<Button type="button" variante="contorno" onClick={()=>{setErro('');setReler(n=>n+1)}}>Tentar novamente</Button>}
      {perfil&&<>
        <Campo rotulo="Nome no WhatsApp" htmlFor={id+'-nome'}><Input id={id+'-nome'} maxLength={100} value={nome} onChange={e=>setNome(e.target.value)} /></Campo>
        <Button type="button" tamanho="sm" disabled={!!ocupado||nome.trim().length<3||nome.trim()===perfil.nome} onClick={()=>void salvar('nome')}>Salvar nome</Button>
        <Campo rotulo="Descrição no WhatsApp" htmlFor={id+'-descricao'}><Textarea id={id+'-descricao'} rows={2} maxLength={512} value={descricao} onChange={e=>setDescricao(e.target.value)} /></Campo>
        <Button type="button" tamanho="sm" disabled={!!ocupado||descricao.trim()===perfil.descricao} onClick={()=>void salvar('descricao')}>Salvar descrição</Button>
        <Campo rotulo="Logo no WhatsApp" htmlFor={id+'-logo'} ajuda={(perfil.temLogo?'Já tem logo. ':'')+'PNG ou JPEG de até 256 KB.'}>
          <Input id={id+'-logo'} type="file" accept="image/png,image/jpeg" onChange={e=>setLogo(e.target.files?.[0])} />
        </Campo>
        <Button type="button" tamanho="sm" disabled={!!ocupado||!logo} onClick={()=>void salvar('logo')}>Aplicar logo</Button>
      </>}
    </div>}
  </div>
}
