# Cobertura de los tutoriales

> Generada desde el contenido declarativo, no a mano: `frontend/src/features/tours/content/tours.json`.

| Dato | Valor | Fuente |
|---|---|---|
| Funcionalidades inventariadas | 87 | `inventory` |
| Tutoriales | 10 | `tours` |
| Objetivos declarados | 92 | `targets` |
| Niveles | 1–3 | `level` de cada tutorial |

## Cómo se comprueba

```bash
cd frontend
npx vitest run src/features/tours     # cobertura, ids únicos y markup seguro
```

Las pruebas verifican que el inventario conserva las 87 funcionalidades y los 10 tutoriales, que no hay pasos con identificadores duplicados y que el markup de cada paso es del subconjunto admitido.

## Relación con la consola anterior

La matriz detallada por control y por vista que generaba `scripts/tour_matrix.py` correspondía al DOM de Streamlit y desapareció con esa capa (ticket #28). La cobertura funcional se mantiene: los mismos 10 tutoriales y el mismo inventario, con objetivos ahora declarados por `data-tour-id` en los componentes React. Los pasos cuyo objetivo aún no existe en una vista se muestran sin resaltado, sin romper el tutorial.
