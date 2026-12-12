import { useOutletContext } from 'react-router';
import { QueryState } from '../results/QueryState';
import { PageViewer } from '../viewer/PageViewer';
import { useCollectionPages } from '../viewer/api';
import type { PortalContext } from './context';
import { ValidationActions } from './ValidationActions';

/**
 * Aba "Páginas": o mesmo visualizador do auditor, com a validação no painel do achado. Validar
 * aqui ou na aba de validação dá no mesmo (a decisão vale para o problema inteiro).
 */
export function PagesTab() {
  const { collectionId, institutionId } = useOutletContext<PortalContext>();
  const pages = useCollectionPages(collectionId, institutionId);
  return (
    <QueryState
      query={pages}
      loadingText="Carregando as páginas…"
      errorTitle="Não foi possível carregar as páginas"
    >
      {(viewer) => (
        <PageViewer
          viewer={viewer}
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
      )}
    </QueryState>
  );
}
