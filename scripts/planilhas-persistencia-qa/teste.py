# Teste do componente da rota real /app/planilhas, em Chromium + serviço HTTP/PGlite local.
import os
from io import BytesIO
from pathlib import Path
from openpyxl import load_workbook
import fitz
from playwright.sync_api import sync_playwright, expect

url="http://127.0.0.1:"+os.environ.get("PLANILHAS_QA_PORT","54130")
off=os.environ.get("PLANILHAS_QA_OFF")=="1"
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.environ.get("CHROMIUM_EXECUTABLE","/usr/bin/chromium"),headless=True,args=["--no-sandbox","--disable-gpu","--no-zygote","--disable-dev-shm-usage"])
    page=browser.new_page()
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith(url+'/') else r.abort())
    page.on("dialog",lambda d:d.accept())
    page.on("pageerror",lambda e:print("PAGE ERROR",e,flush=True))
    page.goto(url+"/app/planilhas")
    def entrar(user):
        page.get_by_role("button",name="Entrar "+user).click()
        expect(page.get_by_label("Empresa de teste")).to_be_visible()
    def empresa(nome):
        page.get_by_label("Empresa de teste").select_option(label=nome)
    def abrir_editor():
        summary=page.get_by_text("Planilhas de serviços e engenharia",exact=True)
        expect(summary).to_be_visible(timeout=10000)
        if not summary.locator("..").evaluate("(d) => d.open"): summary.click()
    entrar("owner")
    abrir_editor()
    if off:
        empresa("Alfa"); abrir_editor()
        expect(page.get_by_text("Nenhum dado é salvo na plataforma.",exact=False)).to_be_visible()
        assert page.request.get(url+"/__qa/estado").json()["totalRpc"]==0
        print("PASS flag padrão OFF; nenhum RPC de persistência")
    else:
        expect(page.get_by_text("Selecione uma empresa ativa",exact=False)).to_be_visible()
        empresa("Alfa"); abrir_editor()
        titulo=page.get_by_label("Título do orçamento")
        proc=page.get_by_label("Identificação do processo (opcional)")
        salvar=page.get_by_role("button",name="Salvar orçamento")
        expect(salvar).to_be_enabled(timeout=10000)
        titulo.fill("Projeto Alfa")
        proc.fill("001/2026")
        item=page.get_by_role("group",name="Item 1")
        item.get_by_label("Serviço ou item").fill("Serviço de ensaio")
        item.get_by_label("Unidade",exact=True).fill("m²")
        item.get_by_label("Quantidade").fill("2,5")
        item.get_by_label("Materiais / un. (R$)").fill("1.250,10")
        page.get_by_label("Aplicar meu BDI").check()
        page.get_by_label("BDI (%)",exact=True).fill("10")
        perdido=[False]
        def perder_primeira_resposta(route):
            body=route.request.post_data_json
            if body and body.get("p_acao")=="salvar" and not perdido[0]:
                resposta=route.fetch()
                assert resposta.ok
                perdido[0]=True
                route.abort("failed")
            else:
                route.continue_()
        page.route("**/rpc/planilhas_engenharia_orcamentos",perder_primeira_resposta)
        salvar.click()
        expect(page.get_by_text("Salvamento confirmado pelo servidor.",exact=True)).to_have_count(0)
        page.get_by_role("button",name="Confirmar última tentativa").click()
        expect(page.get_by_text("Salvamento confirmado pelo servidor.",exact=True)).to_be_visible()
        expect(page.get_by_role("button",name="Versão 1",exact=True)).to_have_count(1)
        proc.fill("002/2026")
        salvar.click()
        expect(page.get_by_role("button",name="Versão 2",exact=True)).to_be_visible()
        print("PASS empresa explícita; salva com ack de backend e cria histórico")
        empresa("Beta"); abrir_editor()
        expect(page.get_by_text("Nenhum orçamento salvo para esta empresa.",exact=True)).to_be_visible()
        expect(page.get_by_role("button",name="Abrir orçamento Projeto Alfa")).to_have_count(0)
        titulo.fill("Projeto Beta"); salvar.click()
        expect(page.get_by_role("button",name="Abrir orçamento Projeto Beta")).to_be_visible()
        empresa("Alfa"); abrir_editor()
        page.reload(); abrir_editor()
        page.get_by_role("button",name="Abrir orçamento Projeto Alfa").click()
        expect(proc).to_have_value("002/2026")
        expect(page.get_by_label("BDI (%)",exact=True)).to_have_value("10")
        page.get_by_role("button",name="Versão 1",exact=True).click()
        expect(proc).to_have_value("001/2026")
        expect(salvar).to_be_disabled()
        page.get_by_role("button",name="Restaurar esta versão").click()
        expect(page.get_by_role("button",name="Versão 3 (restaurada)")).to_be_visible()
        with page.expect_download() as evento:
            page.get_by_role("button",name="Baixar Excel",exact=True).click()
        xlsx=load_workbook(BytesIO(Path(evento.value.path()).read_bytes()),data_only=True)
        assert xlsx["Orçamento"]["K7"].value==3437.78
        with page.expect_download() as evento:
            page.get_by_role("button",name="Baixar PDF",exact=True).click()
        with fitz.open(stream=Path(evento.value.path()).read_bytes(),filetype='pdf') as pdf:
            texto=" ".join(p.get_text() for p in pdf)
            assert "3.437,78" in texto and "001/2026" in texto
        print("PASS navega empresas, reabre após reload, restaura histórico e preserva Excel/PDF/BDI")
        for i in range(4,13):
            proc.fill(f"{i:03}/2026")
            salvar.click()
            expect(page.get_by_role("button",name=f"Versão {i}",exact=True)).to_be_visible()
        proc.fill("013/2026")
        salvar.click()
        expect(page.get_by_role("alert").filter(has_text="Limite de versões ou armazenamento atingido")).to_be_visible()
        expect(page.get_by_role("button",name="Versão 1",exact=True)).to_be_visible()
        expect(page.get_by_text("Salvamento confirmado pelo servidor.",exact=True)).to_have_count(0)
        print("PASS limite recusa a gravação, sem falso salvo ou remoção de versões")
        page.get_by_role("button",name="Sair da fixture").click()
        entrar("member")
        abrir_editor()
        empresa("Beta"); abrir_editor()
        expect(page.get_by_role("alert").filter(has_text="Você não tem acesso")).to_be_visible()
        expect(page.get_by_role("button",name="Abrir orçamento Projeto Beta")).to_have_count(0)
        empresa("Alfa"); abrir_editor()
        expect(page.get_by_role("button",name="Abrir orçamento Projeto Alfa")).to_be_visible()
        print("PASS troca de sessão e grant explícito por empresa")
        page.request.post(url+"/__qa/sem-rpc")
        page.reload(); abrir_editor()
        expect(page.get_by_role("alert").filter(has_text="O salvamento no servidor ainda não está disponível")).to_be_visible()
        expect(salvar).to_have_count(0)
        expect(titulo).to_be_visible()
        print("PASS migração ausente mantém o editor, sem falso salvo")
    browser.close()
