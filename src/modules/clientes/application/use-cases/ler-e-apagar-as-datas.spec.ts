import { NotFoundException } from '@nestjs/common';
import { ListarEventosClienteUseCase } from './listar-eventos-cliente.use-case';
import { ApagarEventosClienteUseCase } from './apagar-eventos-cliente.use-case';
import type { ClienteEventoComId } from '../../domain/ports/repositories/cliente-evento-repository.port';

/**
 * LER E APAGAR AS DATAS, COM O VERBO CERTO — 21/12/2026.
 *
 * ==========================================================================
 * Horas depois de a tabela subir, ele foi montar a mensagem para o integrador
 * e viu o buraco: *"pelo PUT nao e o verbo correto para consultar.. nao
 * acha?"*. E logo em seguida, testando um PUT de corpo vazio: *"ele vai
 * querer apagar... vai ter que mandar vazio so para apagar..???"*.
 *
 * Hoje sim: ler e `PUT` sem o campo `eventos`, e apagar e `"eventos": []`.
 * Funciona, mas e efeito colateral de outra decisao, nao leitura.
 *
 * NAO HA `POST` NEM `PATCH`, e a razao e dele: *"apenas o safira vai colocar
 * esses dados.. entao nao vai ter 2 escritores"*. Com um escritor so,
 * corrigir uma data e reenviar o `PUT` com a lista certa — como no
 * `PUT /movimentacoes`. Rota de escrita por evento criaria dado que o proximo
 * sync apagaria em silencio.
 *
 * O `DELETE` escapa dessa objecao: ele nao cria dado que o ERP desconhece,
 * remove dado que nao devia estar la.
 * ==========================================================================
 */

const CLIENTE = 'c-1';
const VIZINHO = 'c-2';

/** O uuid DA LINHA, que o GET devolve e o DELETE recebe de volta. */
const LINHA = '7f1c0a3e-0000-4000-8000-000000000001';
/** Uma linha que nao existe — o caso do 404. */
const OUTRA_LINHA = '7f1c0a3e-0000-4000-8000-000000000009';

function evento(over: Partial<ClienteEventoComId> = {}): ClienteEventoComId {
  return {
    id: LINHA,
    tipoIdErp: '1',
    tipoCodigoErp: 'ANIVER',
    data: '1985-03-14',
    ativo: true,
    ...over,
  };
}

/** O cliente existe, menos quando o id e 'sumido'. */
function clienteRepoDublado() {
  return {
    buscarPorId: jest.fn((id: string) =>
      Promise.resolve(id === 'sumido' ? null : { id }),
    ),
  };
}

function eventoRepoDublado(
  eventos: ClienteEventoComId[] = [],
  apagouUm = true,
) {
  return {
    listarDoCliente: jest.fn().mockResolvedValue(eventos),
    substituir: jest.fn(),
    apagarDoCliente: jest.fn().mockResolvedValue(undefined),
    apagarUm: jest.fn().mockResolvedValue(apagouUm),
  };
}

describe('ler as datas do cliente', () => {
  it('devolve as datas que o cliente tem', async () => {
    const eventoRepo = eventoRepoDublado([
      evento({ tipoIdErp: '1', tipoCodigoErp: 'ANIVER' }),
      evento({ tipoIdErp: '2', tipoCodigoErp: 'CASAMENTO', data: '2010-09-02' }),
    ]);
    const alvo = new ListarEventosClienteUseCase(
      clienteRepoDublado() as never,
      eventoRepo as never,
    );

    const lista = await alvo.execute(CLIENTE);

    expect(lista.map((e) => e.tipoCodigoErp)).toEqual(['ANIVER', 'CASAMENTO']);
    expect(eventoRepo.listarDoCliente).toHaveBeenCalledWith(CLIENTE);
  });

  /*
   * O ID TEM DE SAIR NA LEITURA. Sem ele o `DELETE` de uma data e
   * inalcancavel: quem le nao tem como nomear a linha que quer tirar. Foi o
   * que a pergunta dele expos — *"mas nao pode apagar pelo o uuid?"* — e na
   * primeira versao nao podia, porque o GET nao devolvia o uuid.
   */
  it('cada data sai com o id da linha', async () => {
    const alvo = new ListarEventosClienteUseCase(
      clienteRepoDublado() as never,
      eventoRepoDublado([evento({ id: LINHA })]) as never,
    );

    const [primeira] = await alvo.execute(CLIENTE);

    expect(primeira.id).toBe(LINHA);
  });

  /*
   * LISTA VAZIA NAO E 404. O cliente existe; a colecao e que esta vazia.
   * Devolver 404 aqui faria o integrador achar que errou o id.
   */
  it('cliente sem nenhuma data devolve lista vazia, e NAO 404', async () => {
    const alvo = new ListarEventosClienteUseCase(
      clienteRepoDublado() as never,
      eventoRepoDublado([]) as never,
    );

    await expect(alvo.execute(CLIENTE)).resolves.toEqual([]);
  });

  it('cliente que nao existe da 404', async () => {
    const alvo = new ListarEventosClienteUseCase(
      clienteRepoDublado() as never,
      eventoRepoDublado([]) as never,
    );

    await expect(alvo.execute('sumido')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('nem chega a consultar as datas de um cliente que nao existe', async () => {
    const eventoRepo = eventoRepoDublado([]);
    const alvo = new ListarEventosClienteUseCase(
      clienteRepoDublado() as never,
      eventoRepo as never,
    );

    await expect(alvo.execute('sumido')).rejects.toThrow();
    expect(eventoRepo.listarDoCliente).not.toHaveBeenCalled();
  });
});

describe('apagar as datas do cliente', () => {
  describe('a colecao inteira', () => {
    it('apaga as datas daquele cliente', async () => {
      const eventoRepo = eventoRepoDublado([evento()]);
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepo as never,
      );

      await alvo.execute({ idCliente: CLIENTE });

      expect(eventoRepo.apagarDoCliente).toHaveBeenCalledWith(CLIENTE);
    });

    /*
     * O VIZINHO NAO SOME. O `apagarDoCliente` leva o id na mao: se um dia
     * alguem trocar por um delete sem filtro, este teste cai.
     */
    it('nao apaga as datas de outro cliente', async () => {
      const eventoRepo = eventoRepoDublado([evento()]);
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepo as never,
      );

      await alvo.execute({ idCliente: CLIENTE });

      expect(eventoRepo.apagarDoCliente).not.toHaveBeenCalledWith(VIZINHO);
      expect(eventoRepo.apagarDoCliente).toHaveBeenCalledTimes(1);
    });

    /*
     * IDEMPOTENTE. Apagar o que ja esta vazio nao e erro — a colecao existe,
     * e o resultado pedido (nenhuma data) ja e o estado atual.
     */
    it('cliente sem nenhuma data nao da erro', async () => {
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepoDublado([]) as never,
      );

      await expect(alvo.execute({ idCliente: CLIENTE })).resolves.toBeUndefined();
    });

    it('cliente que nao existe da 404', async () => {
      const eventoRepo = eventoRepoDublado([]);
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepo as never,
      );

      await expect(alvo.execute({ idCliente: 'sumido' })).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(eventoRepo.apagarDoCliente).not.toHaveBeenCalled();
    });
  });

  describe('uma data so', () => {
    /*
     * PELO NOSSO UUID, e nao pelo `tipoIdErp` — troca pedida por ele:
     * *"mas nao pode apagar pelo o uuid?"*. E o mesmo desenho do
     * `DELETE /movimentacoes/:id`, cujo comentario diz a razao: obriga um GET
     * antes, entao ninguem apaga de cabeca um id que acha que sabe. Pesou
     * tambem que ninguem conhece os `tipoIdErp` reais do Safira ainda.
     *
     * O CLIENTE VAI JUNTO NA CHAMADA. O uuid da linha ja seria unico, mas sem
     * o cliente no filtro um id adivinhado apagaria data de outra pessoa.
     */
    it('apaga pelo uuid da linha, com o cliente junto', async () => {
      const eventoRepo = eventoRepoDublado([evento()], true);
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepo as never,
      );

      await alvo.execute({ idCliente: CLIENTE, eventoId: LINHA });

      expect(eventoRepo.apagarUm).toHaveBeenCalledWith(CLIENTE, LINHA);
      expect(eventoRepo.apagarDoCliente).not.toHaveBeenCalled();
    });

    /*
     * AQUI 404 E CERTO, ao contrario da colecao: um recurso ESPECIFICO foi
     * nomeado. Mesmo principio do `RemoverMovimentacaoUseCase` — num endpoint
     * destrutivo, "nao achei" precisa ser dito, senao quem chamou acredita
     * ter apagado alguma coisa.
     */
    it('uuid que nao tem linha nenhuma da 404', async () => {
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepoDublado([], false) as never,
      );

      await expect(
        alvo.execute({ idCliente: CLIENTE, eventoId: OUTRA_LINHA }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('cliente que nao existe da 404 antes de tentar apagar', async () => {
      const eventoRepo = eventoRepoDublado([], true);
      const alvo = new ApagarEventosClienteUseCase(
        clienteRepoDublado() as never,
        eventoRepo as never,
      );

      await expect(
        alvo.execute({ idCliente: 'sumido', eventoId: LINHA }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(eventoRepo.apagarUm).not.toHaveBeenCalled();
    });
  });
});
