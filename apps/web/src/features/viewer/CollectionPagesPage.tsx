import { useParams } from 'react-router';
import { Page, PageHeader } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { Breadcrumb } from '../results/Breadcrumb';
import { QueryState } from '../results/QueryState';
import { useCollectionPages } from './api';
import { ValidationActions } from '../inspection/ValidationActions';
import { PageViewer } from './PageViewer';

/** Auditor: as páginas de um portal numa coleta, com todos os achados marcados. */
export function CollectionPagesPage() {
  const params = useParams();
  const collectionId = Number(params.collectionId);
  const institutionId = Number(params.institutionId);
  const pages = useCollectionPages(collectionId, institutionId);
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
                  { to: '/historico', label: 'Histórico de coletas' },
                  { to: `/coletas/${collectionId}`, label: `Coleta #${collectionId}` },
                ]}
                current={`Páginas de ${viewer.institution.acronym}`}
              />
            }
            title={`Páginas de ${viewer.institution.name} (${viewer.institution.acronym})`}
            documentTitle={`Páginas — ${viewer.institution.acronym} — coleta #${collectionId}`}
            description="Cada página como estava na coleta, com uma caixa sobre cada achado do axe (pendentes, confirmados e falsos positivos)."
            meta={[
              { label: 'Páginas', value: viewer.pages.length },
              {
                label: 'Achados',
                value: viewer.pages.reduce((n, p) => n + p.markers.length, 0),
              },
              ...(viewer.collectedAt
                ? [{ label: 'Coleta', value: formatDate(viewer.collectedAt) }]
                : []),
            ]}
          />
          <PageViewer
            viewer={viewer}
            // Validar aqui ou na inspeção dá no mesmo: a decisão vale para o problema inteiro.
            renderActions={(marker) => (
              <ValidationActions
                key={marker.findingId}
                collectionId={collectionId}
                institutionId={institutionId}
                findingId={marker.findingId}
                ruleId={marker.ruleId}
                validation={marker.validation}
                validatedAutomatically={marker.validatedAutomatically}
                validationNote={marker.validationNote}
                label={`${marker.title} (${marker.selector})`}
              />
            )}
          />
        </Page>
      )}
    </QueryState>
  );
}
