import { useParams } from 'react-router';
import { Page, PageHeader } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { Breadcrumb } from '../results/Breadcrumb';
import { QueryState } from '../results/QueryState';
import { usePublicPages } from './api';
import { PageViewer } from './PageViewer';

/** Visão pública: as páginas da coleta publicada, com os problemas confirmados marcados. */
export function PublicPagesPage() {
  const id = Number(useParams().id);
  const pages = usePublicPages(id);
  return (
    <QueryState
      query={pages}
      loadingText="Carregando as páginas…"
      errorTitle="Não foi possível carregar as páginas"
    >
      {(viewer) => (
        <Page className="gap-6">
          <PageHeader
            breadcrumb={
              <Breadcrumb
                items={[
                  { to: '/instituicoes', label: 'Instituições' },
                  { to: `/instituicoes/${id}`, label: viewer.institution.acronym },
                ]}
                current="Páginas"
              />
            }
            title={`Páginas do portal ${viewer.institution.acronym}, com os problemas marcados`}
            documentTitle={`Páginas — ${viewer.institution.acronym}`}
            description="Cada página como estava na coleta, com uma caixa sobre cada problema confirmado. Escolha um problema na lista ou clique numa caixa para ver o que é."
            meta={[
              { label: 'Páginas avaliadas', value: viewer.pages.length },
              ...(viewer.collectedAt
                ? [{ label: 'Coleta', value: formatDate(viewer.collectedAt) }]
                : []),
            ]}
          />
          <PageViewer viewer={viewer} />
        </Page>
      )}
    </QueryState>
  );
}
