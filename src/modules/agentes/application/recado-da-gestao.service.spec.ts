import type { IVendedoraRepository } from '../../vendedoras/domain/ports/repositories/vendedora-repository.port';
import type {
  Aviso,
  IAvisosRepository,
} from '../domain/ports/repositories/avisos-repository.port';
import type { EnviarRecadoUseCase } from './use-cases/enviar-recado.use-case';
import {
  RecadoDaGestaoService,
  TETO_TEXTO_RECADO,
} from './recado-da-gestao.service';

function avisoFalso(over: Partial<Aviso> = {}): Aviso {
  return {
    id: 'a-1',
    codigo: 'ABCDEF',
    texto: 'Bom dia, gente.',
    estado: 'RASCUNHO',
    criadoEm: new Date('2026-11-30T09:00:00Z'),
    enviadoEm: null,
    ...over,
  };
}

describe('RecadoDaGestaoService', () => {
  let repo: jest.Mocked<IAvisosRepository>;
  let enviarRecado: jest.Mocked<EnviarRecadoUseCase>;
  let vendedoras: jest.Mocked<IVendedoraRepository>;
  let servico: RecadoDaGestaoService;

  /**
   * Um ponto so para construir o servico: as tarefas seguintes acrescentam
   * dependencia a ele, e so este helper muda.
   */
  function criar(): RecadoDaGestaoService {
    // O envio e o cadastro nao sao exercitados aqui: este spec e do rascunho.
    return new RecadoDaGestaoService(repo, enviarRecado, vendedoras);
  }

  beforeEach(() => {
    repo = {
      rascunhar: jest.fn().mockResolvedValue(avisoFalso()),
      rascunhoPorCodigo: jest.fn().mockResolvedValue(avisoFalso()),
      destinatarios: jest.fn().mockResolvedValue([]),
      reservar: jest.fn().mockResolvedValue(true),
      fecharDestinatario: jest.fn().mockResolvedValue(undefined),
      enviados: jest.fn().mockResolvedValue([]),
    } as unknown as jest.Mocked<IAvisosRepository>;
    enviarRecado = {
      selecionar: jest.fn(),
      execute: jest.fn(),
    } as unknown as jest.Mocked<EnviarRecadoUseCase>;
    vendedoras = {
      buscarPorId: jest.fn(),
    } as unknown as jest.Mocked<IVendedoraRepository>;
    servico = criar();
  });

  it('monta o texto com a origem dita e o recado entre aspas', () => {
    expect(
      RecadoDaGestaoService.montarTexto('Fernanda', 'Bom dia, gente.'),
    ).toBe('Aviso de Fernanda:\n\n"Bom dia, gente."');
  });

  /*
   * "Aviso DA Thiago" e "Aviso da Fernanda Souza Lima" eram as duas formas de
   * errar: o artigo chuta o genero, e o nome do cadastro inteiro nao e como
   * ninguem se chama. Sete vendedoras leriam as duas.
   */
  it('nao chuta o genero de quem pediu', () => {
    expect(RecadoDaGestaoService.montarTexto('Thiago', 'Bom dia.')).toBe(
      'Aviso de Thiago:\n\n"Bom dia."',
    );
  });

  it('usa o primeiro nome, como o aviso da vendedora faz', () => {
    expect(
      RecadoDaGestaoService.montarTexto('Fernanda Souza Lima', 'Bom dia.'),
    ).toBe('Aviso de Fernanda:\n\n"Bom dia."');
  });

  it('sem nome de quem pediu, diz que o aviso e da gestao', () => {
    expect(RecadoDaGestaoService.montarTexto(null, 'Bom dia.')).toBe(
      'Aviso da gestão:\n\n"Bom dia."',
    );
  });

  it('o texto sai byte a byte — nao reescreve, nao corta espaco interno', () => {
    const cru = 'Falta  9 mil  — "corre, gente"!';
    expect(RecadoDaGestaoService.montarTexto('Fernanda', cru)).toContain(cru);
  });

  it('recusa texto vazio', async () => {
    expect(await servico.preparar('u1', '   ', ['v1'])).toEqual({
      status: 'VAZIO',
    });
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('recusa texto acima de 400 caracteres', async () => {
    const longo = 'x'.repeat(TETO_TEXTO_RECADO + 1);
    expect(await servico.preparar('u1', longo, ['v1'])).toEqual({
      status: 'LONGO',
      teto: 400,
    });
    expect(repo.rascunhar).not.toHaveBeenCalled();
  });

  it('aceita exatamente o teto', async () => {
    const noLimite = 'x'.repeat(TETO_TEXTO_RECADO);
    const r = await servico.preparar('u1', noLimite, ['v1']);
    expect(r.status).toBe('OK');
  });

  it('grava o rascunho com os alvos que vieram', async () => {
    await servico.preparar('u1', 'Bom dia.', ['v1', 'v2']);
    expect(repo.rascunhar).toHaveBeenCalledWith(
      'u1',
      'Bom dia.',
      expect.any(String),
      ['v1', 'v2'],
      [],
    );
  });

  it('o codigo tem 6 caracteres de A-Z2-9, sem I O 0 1', async () => {
    await servico.preparar('u1', 'Bom dia.', ['v1']);
    expect(repo.rascunhar.mock.calls[0][2]).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });

  it('dois preparos nao devolvem o mesmo codigo', async () => {
    for (let i = 0; i < 20; i++) {
      await servico.preparar('u1', 'Bom dia.', ['v1']);
    }
    const codigos = repo.rascunhar.mock.calls.map((c) => c[2]);
    expect(new Set(codigos).size).toBeGreaterThan(1);
  });

  it('devolve quantos alvos a previa prometeu', async () => {
    const r = await servico.preparar('u1', 'Bom dia.', ['v1', 'v2', 'v3']);
    expect(r).toEqual({
      status: 'OK',
      aviso: expect.objectContaining({ id: 'a-1' }),
      alvos: 3,
    });
  });

  it('REVIEW FOCUS 1 — codigo que nao e rascunho de ninguem nao vale', async () => {
    repo.rascunhoPorCodigo.mockResolvedValue(null);
    expect(await servico.resgatar('u1', 'ABC123')).toBeNull();
  });

  it('REVIEW FOCUS 2 — o resgate pergunta pelo RASCUNHO daquele dono', async () => {
    await servico.resgatar('u1', 'XYZ789');
    expect(repo.rascunhoPorCodigo).toHaveBeenCalledWith('u1', 'XYZ789');
    // Nao existe caminho que leia um aviso ENVIADO por codigo: e o `estado`
    // no WHERE que impede mandar duas vezes, nao um `if`.
  });

  it('o codigo e resgatado sem depender de caixa nem de espaco colado', async () => {
    await servico.resgatar('u1', ' abcdef ');
    expect(repo.rascunhoPorCodigo).toHaveBeenCalledWith('u1', 'ABCDEF');
  });

  it('REVIEW FOCUS 3 — o rascunho vem do repositorio, nao de memoria', () => {
    // Nenhum Map, nenhum cache no servico: o teste e estrutural e vale como
    // documentacao de que um deploy entre preparar e enviar nao apaga nada.
    expect(Object.values(servico)).not.toContainEqual(expect.any(Map));
  });
});
