# TEST COVERAGE MAPPING — pruebas existentes ↔ capacidades del baseline

> Mapa de las **pruebas originales** del baseline `1f8e06bc0770dc84d8db8bbcf9b8cc3dad4ffc9c` y de
> dónde vive hoy cada aserción tras la migración. No es un plan de pruebas: es el inventario que
> permite saber, al tocar una capacidad, qué prueba existe y dónde. Los IDs de capacidad son los de
> `reference/parity.md` (`MIGRATION_MATRIX.md`); el estado por fila, en su §7.
>
> Recuento estático: **40 módulos**, **452 funciones de test** (`ast`, funciones `test_*` de nivel de
> módulo; `parametrize` no se expande). Estado final: **36 EQUIVALENT / 4 PARTIAL / 0 LOST**. La
> comprobación de que este mapa sigue completo la ejecuta
> `tests/unit/test_coverage_mapping.py` (gate `python_quality`: suite completa verde, 1004 tests).

## 1. Convenciones

- **Cubierto**: existe al menos una aserción que falla si la capacidad se rompe.
- **Parcial**: hay prueba, pero de una parte (p. ej. solo el escapado HTML, no la vista completa).
- **Ninguno**: no hay prueba real; la capacidad se apoya en evidencia manual o en documentación.
- Los módulos con `pytest.skip` condicional se listan en §6.

## 2. Consola, presentación y flujos de la vista Tráfico

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Arranque de la consola sin helper ni modelo (F01, F38) | `tests/unit/test_dashboard_ui.py` | `test_traffic_view_runs_without_helper_or_model`: `AppTest` renderiza Tráfico con fixtures | Parcial (smoke de arranque) |
| Reglas no ofrece acción de red sin helper acreditado (F23, F27, S01) | `test_dashboard_ui.py` | `test_rules_view_offers_no_network_action_without_accredited_helper` | Cubierto |
| Texturas locales originales (V01, V03) | `test_dashboard_ui.py` | `test_original_textures_are_served_locally_with_recorded_hashes`: bytes servidos == SHA-256 de `assets.json` | Cubierto |
| Fuentes listadas por el servidor y claves no escapables (F01) | `tests/unit/test_dashboard_services.py` | `test_sources_are_server_listed_and_keys_cannot_escape` | Cubierto |
| Upload: formato, tamaño y contenido (F02) | `test_dashboard_services.py` | `test_upload_validates_format_size_and_content` | Cubierto |
| Evidencia ausente se muestra como ausente (F09, F38) | `test_dashboard_services.py` | `test_missing_evidence_is_shown_as_missing` | Cubierto |
| Filtros: Y entre dimensiones, O dentro de una (F06) | `test_dashboard_services.py` | `test_filters_combine_dimensions_with_and_values_with_or` | Cubierto |
| Simulación web == CLI y obsolescencia (F20, F21) | `test_dashboard_services.py` | `test_web_simulation_equals_cli_and_goes_stale` | Cubierto |
| Excepción por dominio en IP compartida no ensancha el bloqueo (F09, F22) | `test_dashboard_services.py` | `test_domain_exception_on_shared_ip_never_widens_the_block` | Cubierto |
| Regla ML no puede bloquear; modelo incompatible → determinista (F05, F11) | `test_dashboard_services.py` | `test_ml_rule_cannot_block_and_incompatible_model_keeps_deterministic` | Cubierto |
| Sin helper: APPLY no disponible, MONITOR sí (F23, F38) | `test_dashboard_services.py` | `test_without_helper_apply_is_unavailable_but_monitor_works` | Cubierto |
| Correlación de revisión efectiva: id + digest + plan (F22, F23) | `test_dashboard_services.py` | `test_effective_revision_needs_id_digest_and_plan` | Cubierto |
| Replay: orden e intervalos relativos (F10) | `test_dashboard_services.py` | `test_replay_keeps_order_and_relative_intervals` | Cubierto |
| Escapado de todo valor de datos en HTML (V12, S02) | `test_dashboard_services.py` | `test_html_from_data_is_escaped` | Parcial (una ruta) |
| Configuración: rutas relativas y transporte desconocido (F34, S02) | `test_dashboard_services.py` | `test_console_config_rejects_relative_paths_and_unknown_transport` | Cubierto |
| Chip y bloque de contexto de ejecución (F33) | `tests/unit/test_dashboard_execution.py` | `test_traffic_view_shows_the_execution_status_chip` | Cubierto |
| Procedencia de demo `LAB_DEMO` en la consola (X04, S05) | `test_dashboard_execution.py` | `test_demo_provenance_is_carried_to_the_console`, `test_demo_source_renders_with_lab_chip` | Cubierto |
| Estados degradados de ejecución (`UNSUPPORTED`/`NOT_RUNNING`/`STALE`/`UNAVAILABLE`/`MISMATCH`) (F33) | `test_dashboard_execution.py` | `test_without_record_or_support_the_console_says_unsupported`, `…not_running`, `…stale_not_verified`, `…unavailable`, `test_dead_execution_after_a_verified_launch`, `test_live_execution_is_verified_from_the_console` | Cubierto |

## 3. Confirmación, journal e idempotencia de operaciones de red

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Doble confirmación / rerun envían una vez (F25, F26) | `tests/unit/test_dashboard_operations.py` | `test_double_confirm_and_rerun_send_once` | Cubierto |
| Consumo concurrente entre procesos (F25, F30) | idem | `test_concurrent_processes_consume_a_confirmation_once` | Cubierto |
| Reinicio tras persistir recupera la misma petición (F30) | idem | `test_restart_after_persisting_recovers_the_same_request` | Cubierto |
| Timeout después de ejecutar → `unknown` y luego `historical` sin segunda transición (F30) | idem | `test_timeout_after_execution_is_unknown_then_historical_without_second_transition` | Cubierto |
| Helper no alcanzado → no resuelto, reenvía el mismo id (F30, S01) | idem | `test_helper_not_reached_stays_unresolved_and_resends_the_same_id` | Cubierto |
| Envío en curso no se duplica (F30) | idem | `test_send_in_progress_is_not_duplicated` | Cubierto |
| Confirmación caducada / invalidada / id forjado rechazados (F25) | idem | `test_invalidated_expired_and_forged_confirmations_are_refused` | Cubierto |
| Ficheros del journal privados (S01) | idem | `test_journal_files_are_private` | Cubierto |

## 4. Política: reglas, revisiones, MONITOR y SIMULATE

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Precedencia, excepciones por puerto y por SNI, referencia externa (F11, F14, F22) | `tests/unit/test_policy_engine.py` | `test_port_exception_precedence_and_external_reference`, `test_two_ports_same_ip_get_different_decisions`, `test_sni_exception_on_shared_ip_is_monitor_only` | Cubierto |
| Plan de traducibilidad: `install_order`, `monitor_only`, conflictos (F22, F27) | idem | `test_prior_review_or_alert_keeps_the_broad_drop_out_of_the_plan`, `test_global_exception_is_monitor_only_and_never_yields_a_null_agent`, `test_nominal_port_exception_installs_exact_accept_before_drop_for_the_agent` | Cubierto |
| Evidencia ausente vs selector excluyente (D-042) (F09, F14) | idem | `test_missing_evidence_versus_excluding_selector`, `test_d042_dns_flow_makes_name_selector_incompatible_and_keeps_alert`, `test_d042_tls_without_sni_and_exception_that_could_avoid_block_is_review` | Cubierto |
| Validación por campo, solapamientos y nombres (F14, F15) | idem | resto de `test_policy_engine.py` (23 funciones) | Cubierto |
| Contrato ML opcional (D-039), umbral por regla (F05, F11) | `tests/unit/test_policy_ml_events.py` | `test_ml_rules_with_block_or_allow_are_rejected`, `test_rule_threshold_boundary_is_inclusive_and_distinct_from_model_threshold`, `test_real_predict_with_synthetic_bundle_and_deterministic_precedence` | Cubierto (bundle sintético) |
| Modelo ausente/incompatible/entrada inválida → evaluación determinista (F05) | idem | `test_absent_incompatible_and_invalid_inputs_keep_deterministic_evaluation` | Cubierto |
| Replay construye eventos con extremos, ámbito y features (F03, F10) | idem | `test_replay_builds_events_with_endpoints_scope_and_features`, `test_replay_rejects_a_manifest_from_another_session` | Cubierto |
| Alineación de scores tras reordenar; `uid` incoherente/duplicado (F04, F05) | idem | `test_scores_follow_the_event_key_after_reordering`, `test_incoherent_uid_and_duplicate_keys_are_rejected` | Cubierto |
| CRUD del borrador y errores por campo (F11, F12, F13) | `tests/unit/test_policy_store.py` | `test_draft_crud_and_field_errors` | Cubierto |
| Guardar, reabrir en otro proceso, restaurar, historial (F17, F18, F19) | idem | `test_save_reopen_restore_and_history` | Cubierto |
| Borrador obsoleto no sobrescribe revisión más nueva (F16, F17) | idem | `test_stale_draft_cannot_overwrite_a_newer_revision` | Cubierto |
| Restaurar desde pestaña vieja no descarta cambios pendientes (C02) (F16, F19) | idem | `test_restore_from_an_old_tab_cannot_discard_pending_draft_edits` | Cubierto |
| Ubicación del almacén independiente del cwd (F41) | idem | `test_store_location_does_not_depend_on_the_working_directory` | Cubierto |
| Escritores concurrentes con la misma revisión esperada (F16) | idem | `test_concurrent_writers_with_same_expected_revision` | Cubierto |
| Fallo antes de publicar conserva la última revisión válida (F17) | idem | `test_failure_before_publication_preserves_last_valid_revision` | Cubierto |
| CLI == API y simulación no toca el almacén (F20, F41) | idem | `test_cli_matches_api_and_simulation_does_not_touch_the_store` | Cubierto |
| Plan guardado excluye `drop` eclipsado (F22) | idem | `test_saved_revision_plan_excludes_drop_shadowed_by_prior_review` | Cubierto |

## 5. Frontera privilegiada y enforcement

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Contrato cliente↔helper sin kernel: entradas tipadas, exclusiones, rechazo antes de mutar (S01, F24, F25) | `tests/unit/test_enforcement_contract.py` | 19 funciones; p. ej. `test_requests_are_rejected_before_any_mutation`, `test_unauthorized_caller_is_rejected`, `test_host_namespace_is_refused_before_any_operation` | Cubierto (MOCK/contrato) |
| Token: contenido viejo o época distinta → `stale` (S01) | idem | `test_old_token_of_same_content_is_stale_after_transitions`, `test_token_from_another_state_epoch_is_stale` | Cubierto |
| `request_id`: mismo id reejecuta, contenido distinto se rechaza (S01) | idem | `test_same_request_id_replays_and_different_content_…` | Cubierto |
| Selección de motor por plataforma y semántica compartida (F34, S01) | `tests/unit/test_enforcement_engine.py` | `test_select_uses_the_platform_engine`, `test_select_picks_the_windows_engine`, `test_windows_config_validates_scope_and_pipe` | Cubierto (MOCK) |
| `NftEngine`: plan, renderizado, verificación, digest (F27, S01) | `tests/unit/test_enforcement_nft.py` | `test_unrepresentable_plans_are_rejected_with_a_code`, `test_render_limits_to_new_outbound_connections_on_the_perimeter`, `test_plan_digest_binds_the_exact_entries` | Cubierto (adapter puro) |
| Recorrido completo con kernel y nftables reales (F27, F28, F29, F30) | `tests/unit/test_enforcement_userns.py` | `test_walkthrough_passes_every_check`, `test_trace_from_e6_decision_to_kernel_counters`, `test_recovery_never_touches_wrong_namespace_or_foreign_tables`, `test_crashes_unknown_kernel_and_failed_restore_are_explicit` | `ENFORCEMENT_REAL` (userns; skip sin `unshare`+`nft`) |
| Recorrido de la consola con kernel real sin sudo (F27–F32, C03, C05) | `tests/unit/test_dashboard_userns.py` | `test_console_walkthrough_passes_every_check` (20 comprobaciones), `test_block_verdict_requires_the_full_evidence_chain` | `BROWSER`-equivalente sin navegador; skip sin `unshare`+`nft` |
| WFP: transacción, verificación, ACL de SID (F27, S01) | `tests/unit/test_enforcement_wfp.py` | 17 funciones con `FakeApi` | MOCK |
| Helper Windows por Named Pipe: framing, DACL, identidad del cliente (S01, F40) | `tests/unit/test_enforcement_winhelper.py` | 26 funciones con `FakeApi`/`StubEngine` | MOCK |

## 6. Identidad de ejecución (cgroups v2 / Job Objects)

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Contrato, degradación y pertenencia real (F33, X05) | `tests/unit/test_execution_identity.py` | `test_support_detection_reports_reason`, `test_verified_main_process_and_descendants`, `test_reused_pid_is_rejected`, `test_kernel_real_scope_identity_and_cleanup` | MOCK + `PLATFORM_LINUX` (skip de módulo fuera de Linux/cgroup v2) |
| Job Objects e identidad Windows (F33) | `tests/unit/test_execution_windows.py` | 24 funciones con `FakeApi` | MOCK |

## 7. Datos, captura y contrato experimental

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Manifiesto v1: esquema, credenciales nunca aceptadas (S03, X01) | `tests/unit/test_manifest.py` | `test_credentials_are_never_accepted`, `test_schema_is_draft_2020_12`, `test_unknown_provider_is_rejected` | Cubierto |
| Migración v1→v2 idempotente y no destructiva (S03) | `tests/unit/test_manifest_v2.py` | `test_migration_is_idempotent_and_deterministic`, `test_migration_keeps_the_original_manifest_untouched`, `test_migration_records_missing_access_path_instead_of_inventing_it` | Cubierto |
| Contrato de rutas experimental (X01) | `tests/unit/test_routes.py` | `test_contract_declares_four_routes`, `test_route_consistency_rejects_wrong_gateway` | Cubierto |
| Inventario como único punto de entrada (X01) | `tests/unit/test_inventory.py` | `test_pilot_sessions_are_excluded_from_the_inventory`, `test_duplicate_session_is_rejected`, `test_inventory_counts_come_from_existing_logs` | Cubierto |
| Procedencia exhaustiva por reglas de destino (X01) | `tests/unit/test_provenance.py` | `test_provenance_is_exhaustive_over_conn_rows`, `test_process_categories_are_never_assigned_without_evidence` | Cubierto |
| Integridad de logs Zeek (S04) | `tests/unit/test_integrity.py` | `test_tampering_is_detected`, `test_missing_log_set_is_detected` | Cubierto |
| Backfill de metadatos derivados (X01) | `tests/unit/test_backfill.py` | `test_backfill_never_invents_provider_fields`, `test_backfill_directory_is_idempotent`, `test_backfill_preserves_route_contract` | Cubierto |
| Parser Zeek (X01, X02) | `tests/unit/test_zeek_parser.py` | 12 funciones (tipos, `unset`, separadores, errores con fichero/línea/campo) | Cubierto |
| Captura/observación Windows y PCAP/PCAPNG (X01, F40) | `tests/unit/test_capture_windows.py` | 43 funciones con `FakeRunner`/`FakeTable` | MOCK (sin Windows real) |
| Servidor de fixtures del laboratorio (S05) | `tests/unit/test_fixture_server.py` | `test_health_endpoint`, `test_data_endpoint_is_deterministic` | Cubierto |

## 8. Features y modelo

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Contrato de features, anti-leakage, `X`/`y`/`groups` (X02) | `tests/unit/test_dataset_features.py` | `test_x_columns_are_exactly_model_features`, `test_session_id_lives_only_in_groups`, `test_x_contains_no_forbidden_field` | Cubierto (fixtures sintéticos) |
| Ventanas retrospectivas de 60 s, sin fuga futura (X02) | `tests/unit/test_windows.py` | `test_no_future_leakage_when_rows_are_appended`, `test_strictly_later_traffic_never_changes_earlier_rows` | Cubierto |
| Alineación ventana↔flujo (regresión E4) (X02) | `tests/unit/test_alignment.py` | `test_windows_follow_their_flow_from_the_zeek_tsv` | Cubierto |
| Dirección respecto al perímetro (X02) | `tests/unit/test_direction.py` | `test_direction_relative_to_the_agent`, `test_invalid_or_empty_perimeter_is_rejected` | Cubierto |
| QA de duplicados y rangos (X02) | `tests/unit/test_quality.py` | `test_repeated_uid_inside_a_session_is_blocking`, `test_ranges_reject_non_finite_negative_and_ratio_above_one` | Cubierto |
| Publicación atómica y relectura del artefacto (X02, S04) | `tests/unit/test_export.py` | `test_second_run_is_identical_and_does_not_read_its_own_output`, `test_tampered_artifact_is_rejected_on_reload`, `test_failure_during_swap_restores_the_previous_artifact` | Cubierto |
| Destinos de salida: nunca mueve ni borra lo ajeno (S04) | `tests/unit/test_export_paths.py` | `test_symlink_destination_to_a_protected_directory_is_rejected`, `test_preexisting_backups_of_unknown_ownership_are_preserved` | Cubierto |
| Protocolo de evaluación por sesión, pesos y umbral (X03) | `tests/unit/test_model_evaluation.py` | `test_assignment_is_session_level_disjoint_stratified_and_frozen`, `test_out_of_fold_scores_every_dev_row_once_without_session_leakage`, `test_threshold_rule_prefers_lower_fpr_then_closest_to_reference` | Cubierto (sintético) |
| Inferencia, bundle y rechazo de bundles no confiables (X03, S04) | `tests/unit/test_model_inference.py` | `test_corrupt_bundle_is_rejected_before_deserializing`, `test_incompatible_or_untrusted_bundles`, `test_failed_publication_keeps_previous_bundle` | Cubierto (sintético) |
| D-036 flujos de enlace y proveedor no visto (X03) | `tests/unit/test_model_links_providers.py` | `test_link_masks_join_conn_log_and_ignore_same_direction_decoys`, `test_provider_holdout_fits_exclude_the_held_out_provider` | Cubierto (sintético) |

## 9. Plataforma, launchers, CLI e infraestructura

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Confianza en fichero, bloqueo exclusivo, `run_dir`, capacidades (F34, S04) | `tests/unit/test_platform_windows.py` | `test_trust_problem_rejects_a_symlink`, `test_try_lock_is_exclusive_between_two_handles`, `test_capabilities_declare_every_system_dependency` | Cubierto |
| Consola solo loopback y nunca elevada (S02, F34) | idem | `test_console_refuses_anything_but_loopback`, `test_console_refuses_privileges_…` | Cubierto |
| Scripts `scripts/windows/*.ps1` existen, parsean y declaran parámetros (F40) | idem | comprobaciones con `pwsh -Command` sobre los `.ps1` | Parcial (parseo, no ejecución) |
| CLI de la consola: `streamlit run` con cwd correcto (F41) | idem | `test_console_config_takes_run_dir_and_transport_from_the_platform`, `…accepts_the_short_transport_variable`, `…rejects_an_unknown_transport` | Cubierto |
| Infraestructura: Python ≥ 3.14, targets del Makefile, pre-commit, CI, Zeek (Q01, Q08, F41) | `tests/unit/test_infrastructure.py` | `test_python_version_is_supported`, `test_makefile_defines_required_targets`, `test_ci_workflow_runs_quality_gates`, `test_zeek_is_operational_when_installed` | Cubierto (estático; Zeek con skip) |
| Integración de la demo pública E9 (X04) | `tests/integration/test_demo_walkthrough.py` | `test_capture_is_real_and_reaches_zeek`, `test_prepare_is_idempotent_and_clean_removes_only_ours` | `INTEGRATION` (requiere `zeek`, `tcpdump`, namespaces; skip si faltan) |

## 10. Tutoriales

| Capacidad | Módulo de test | Área de aserción | Nivel |
|---|---|---|---|
| Coherencia de la configuración (V15, F35) | `tests/unit/test_dashboard_tour.py` | `test_configuration_has_no_problems`, `test_step_ids_are_unique_and_stable`, `test_no_tutorial_is_a_monolith` | Cubierto |
| Cobertura completa del inventario (F35) | idem | `test_all_inventory_items_are_covered`, `test_there_are_three_levels_and_every_section_has_a_tour`, `test_coverage_document_is_up_to_date` | Cubierto |
| Solo selectores seguros en `prepare`/`cleanup` (F36) | idem | `test_prepare_and_cleanup_only_use_safe_selectors`, `test_validation_rejects_an_unsafe_click` | Cubierto |
| Montaje del motor en la consola (F37) | idem | `test_console_renders_with_the_tour_engine` | Parcial (monta, no recorre) |
| Recorrido real en Chromium (24/24) (V15, F36, F37) | `scripts/tour_browser_check.py` → `docs/evidence/tour/browser-check.json` | script, no pytest | `BROWSER` |

## 11. Capacidades sin prueba real

| Capacidad | ID | Qué falta |
|---|---|---|
| Identidad visual completa (paleta, superficies, jerarquía, tipografía, breakpoints) | V01–V13 | No hay comparación automática por píxel; la única prueba es `test_original_textures_are_served_locally_with_recorded_hashes` (3 texturas) y capturas manuales en `docs/evidence/e8/` |
| Tooltips contextuales | V14 | Sin prueba y sin evidencia dedicada |
| Paginación (`t_page`) y ordenación | F08 | Sin test propio; se cubre indirectamente por el smoke de `AppTest` |
| Estados vacío/carga/error de cada panel | F38 | Solo `test_missing_evidence_is_shown_as_missing` y los estados de ejecución |
| Seguridad HTTP del servidor (XSRF, CORS, `allowedHosts`, API de agentes) | S02 | Evidencia manual `docs/evidence/e8/web-security.txt`; no hay prueba automatizada del handshake WebSocket |
| Launcher Linux de un comando | F39 | Sin test; la validación es el clon limpio documentado en `PROJECT_STATUS.md` (§4, I01–I14) |
| Launcher Windows real | F40 | Solo `-WhatIf` en CI y parseo de los `.ps1` |
| Enforcement real en Windows (WFP, Named Pipe, Job Objects) | F27–F30, S01 | Solo dobles; declarado `UNVERIFIED` en `docs/WINDOWS_HANDOFF.md` §6 |
| Verificación independiente en kernel real | F31, F32 | Solo `test_dashboard_userns.py` / `test_enforcement_userns.py` bajo `unshare -rnm` con `nft`; no hay prueba de sudoers ni de Windows |
| Lint/types/tests del frontend | Q03 | No existe frontend en el baseline |
| Contrato OpenAPI | Q04 | No existe API HTTP en el baseline |
| Regresión visual automática | Q06 | No existe; solo capturas |
| Corpus real de features/modelo | X02, X03 | `data/` y `models/` solo contienen `.gitkeep`: las pruebas usan fixtures sintéticos |
| Instalación en sistema operativo limpio | F39, Q08 | Declarado no acreditado (`PROJECT_STATUS.md` §5 #23) |

## 12. Pruebas condicionadas al entorno (las ejecuta quien tenga laboratorio)

| Módulo | Condición de skip | Efecto si no se cumple |
|---|---|---|
| `tests/unit/test_execution_identity.py` | backend cgroup v2 + `/proc` (skip de **módulo**) | toda la identidad de ejecución Linux queda sin ejecutar |
| `tests/unit/test_enforcement_userns.py` | `unshare` y `nft` + `unshare -rnm nft list ruleset` funciona | se pierde el único recorrido de enforcement con kernel real sin sudo |
| `tests/unit/test_dashboard_userns.py` | idem | se pierde el recorrido de la consola con kernel real (20 comprobaciones) |
| `tests/unit/test_enforcement_contract.py` | Linux (usa ficheros nsfs de `/proc` y uids) | skip de módulo en Windows |
| `tests/integration/test_demo_walkthrough.py` | `zeek`, `tcpdump`, namespaces de usuario (`max_user_namespaces != 0`) | se pierde la integración de la demo pública |
| `tests/unit/test_dashboard_execution.py` | cgroup v2 con gestor de usuario; demo pública generada | pasos concretos se saltan, no el módulo |
| `tests/unit/test_infrastructure.py` | `zeek` instalado | único caso saltado |
| `tests/unit/test_execution_windows.py` | se ejecuta **solo** en Linux (los casos Windows se saltan en Windows y viceversa) | cobertura de plataforma siempre parcial |
| `tests/unit/test_platform_windows.py` | modo POSIX (skip en Windows) y `uid != 0` | pierde las comprobaciones de permisos en Windows/root |
| `tests/unit/test_model_inference.py` | repositorio git presente | un caso saltado |

Riesgo operativo: en un host sin `unshare`/`nft`/`zeek` la suite pasa **sin haber ejercitado**
enforcement real, el recorrido de la consola con kernel ni la demo. Un verde en esas condiciones no
demuestra enforcement (INVARIANTS: «no declarar enforcement real validado por mocks»).

## 13. Correspondencia módulo original → sustituto (T15)

Correspondencia obligatoria: una fila por cada **módulo de prueba** del baseline `1f8e06b`
(40 módulos, 452 funciones `test_*`). `tests/unit/test_coverage_mapping.py` falla si falta un
módulo, si el recuento no coincide, si un sustituto declarado no existe en disco o si una fila
`PARTIAL`/`LOST` no justifica la pérdida.

Estados:

- **EQUIVALENT**: la aserción original sigue ejecutándose tal cual y, donde la tecnología se retira
  (AppTest/Streamlit), un sustituto React/Chromium comprueba el mismo comportamiento observable.
- **PARTIAL**: el sustituto cubre parte de las aserciones originales; lo que falta se justifica.
- **LOST**: ninguna aserción equivalente.

| Módulo original | Funciones | Sustituto real | Estado | Justificación |
|---|---|---|---|---|
| `tests/integration/test_e9_demo.py` | 5 | `tests/integration/test_demo_walkthrough.py` | EQUIVALENT | Mismo módulo y mismas cinco aserciones; se ejecuta en CI Linux y se omite sola sin `zeek`/`tcpdump`/namespaces, igual que en el baseline. |
| `tests/unit/test_alignment.py` | 2 | `tests/unit/test_alignment.py` | EQUIVALENT | Sin cambios: la alineación ventana↔flujo sigue siendo la misma aserción. |
| `tests/unit/test_backfill.py` | 10 | `tests/unit/test_backfill.py` | EQUIVALENT | Sin cambios; la procedencia y la idempotencia del backfill no dependen de la interfaz. |
| `tests/unit/test_capture_windows.py` | 43 | `tests/unit/test_capture_windows.py` | EQUIVALENT | Sin cambios; sigue siendo el contrato de captura/parseo PCAP con dobles, ejecutado en ambas plataformas. |
| `tests/unit/test_dashboard_execution.py` | 9 | `tests/unit/test_application_execution_view.py`; `frontend/tests/trafico.test.tsx`; `frontend/e2e/verificacion.mjs` | PARTIAL | Las siete aserciones de estado de ejecución (`UNSUPPORTED`/`NOT_RUNNING`/`STALE`/`UNAVAILABLE`/`VERIFIED`/procedencia) siguen en pytest contra el mismo servicio, ya sin `AppTest`. Las dos que medían el HTML de la vista heredada (chip de contexto y distintivo `LAB_DEMO`) se retiran con la consola: en Chromium el chip y el distintivo se comprueban en `frontend/tests/trafico.test.tsx` y en `e2e/trafico-detalle.mjs`. |
| `tests/unit/test_dashboard_operations.py` | 8 | `tests/unit/test_application_journal.py`; `frontend/e2e/enforcement.mjs` | EQUIVALENT | Las ocho aserciones del journal (confirmación única, concurrencia entre procesos, reinicio, resultado desconocido, reenvío, envío en curso, forjados y permisos) se conservan íntegras; solo cambia el módulo del que se importan, ya sin adaptador. El recorrido preparar→confirmar y la recuperación se ejerce además en navegador real. |
| `tests/unit/test_dashboard_services.py` | 12 | `tests/unit/test_application_console.py`; `frontend/tests/integration/trafico.test.tsx`; `frontend/e2e/trafico-detalle.mjs` | PARTIAL | Once de las doce aserciones (fuentes, upload, filtros, simulación, evidencia ausente, excepción por dominio, ML, sin helper, correlación, replay, configuración) se conservan en pytest sin el adaptador. La duodécima medía `theme.cell/badge/table` (escapado del HTML que generaba la consola heredada): se retira con esa capa porque React escapa por nodos de texto, y el escapado del cliente se cubre en `frontend/tests/trafico.test.tsx` y el arnés de detalle. |
| `tests/unit/test_dashboard_tour.py` | 12 | `frontend/src/features/tours/content.test.ts`; `frontend/src/features/tours/targets.test.ts`; `frontend/e2e/tours.mjs` | PARTIAL | Las doce aserciones medían el contenido declarativo y el motor de la consola heredada (`tour_content.py`, `tour.py`), que se retiran con ella. Su equivalente es el registro React: coherencia del contenido publicado, unicidad y estabilidad de ids, cobertura del inventario y anclajes obligatorios (`content.test.ts`, `targets.test.ts`) y el recorrido de 87 de los 88 pasos en Chromium (`e2e/tours.mjs`; el paso restante, `r-conflict`, exige un 409 real y sigue registrado en `DEFERRED.md`). |
| `tests/unit/test_dashboard_ui.py` | 3 | `frontend/tests/ui.test.tsx`; `frontend/tests/anchors.test.tsx`; `frontend/e2e/run.mjs` | PARTIAL | El arranque sin helper ni modelo y «sin APPLY sin helper acreditado» se comprueban en las pruebas de componente y en el arranque real del arnés; la primera aserción dependía de `AppTest`. La de texturas locales servidas se cubre con el arnés visual (geometría y píxel con tolerancias del protocolo), no con el hash servido por el motor retirado. |
| `tests/unit/test_dashboard_userns.py` | 2 | `tests/unit/test_dashboard_userns.py` | EQUIVALENT | Mismas dos aserciones con kernel real; se omiten solas sin `unshare`+`nft` (condición registrada en §12). |
| `tests/unit/test_dataset_features.py` | 18 | `tests/unit/test_dataset_features.py` | EQUIVALENT | Sin cambios; contrato de features, antileakage y `X`/`y`/`groups`. |
| `tests/unit/test_direction.py` | 4 | `tests/unit/test_direction.py` | EQUIVALENT | Sin cambios; dirección relativa al perímetro. |
| `tests/unit/test_enforcement_contract.py` | 19 | `tests/unit/test_enforcement_contract.py` | EQUIVALENT | Sin cambios; contrato cliente↔helper, rechazos previos a mutar y tokens. |
| `tests/unit/test_enforcement_engine.py` | 7 | `tests/unit/test_enforcement_engine.py` | EQUIVALENT | Sin cambios; selección de motor por plataforma. |
| `tests/unit/test_enforcement_nft.py` | 7 | `tests/unit/test_enforcement_nft.py` | EQUIVALENT | Sin cambios; plan, render y verificación nftables. |
| `tests/unit/test_enforcement_userns.py` | 4 | `tests/unit/test_enforcement_userns.py` | EQUIVALENT | Mismas cuatro aserciones con kernel real; skip condicional igual que el baseline. |
| `tests/unit/test_enforcement_wfp.py` | 17 | `tests/unit/test_enforcement_wfp.py` | EQUIVALENT | Sin cambios; WFP con dobles (Windows real sigue sin acreditar, §11). |
| `tests/unit/test_enforcement_winhelper.py` | 26 | `tests/unit/test_enforcement_winhelper.py` | EQUIVALENT | Sin cambios; framing, DACL e identidad del helper por Named Pipe. |
| `tests/unit/test_execution_identity.py` | 15 | `tests/unit/test_execution_identity.py` | EQUIVALENT | Sin cambios; cgroups v2, con skip de módulo fuera de Linux, igual que el baseline. |
| `tests/unit/test_execution_windows.py` | 24 | `tests/unit/test_execution_windows.py` | EQUIVALENT | Sin cambios; Job Objects con dobles. |
| `tests/unit/test_export.py` | 11 | `tests/unit/test_export.py`; `tests/unit/test_distribution_bundle.py` | EQUIVALENT | Las once aserciones de publicación atómica siguen; el artefacto de distribución (manifiesto, hashes, vigencia) se comprueba además en `test_distribution_bundle.py` y en `--check-bundle`. |
| `tests/unit/test_export_paths.py` | 11 | `tests/unit/test_export_paths.py` | EQUIVALENT | Sin cambios; destinos, symlinks y contenido ajeno. |
| `tests/unit/test_fixture_server.py` | 3 | `tests/unit/test_fixture_server.py` | EQUIVALENT | Sin cambios; salud, datos deterministas y 404. |
| `tests/unit/test_infrastructure.py` | 10 | `tests/unit/test_infrastructure.py` | EQUIVALENT | Las mismas diez comprobaciones estáticas; `test_ci_workflow_runs_quality_gates` verifica el workflow de T15 (ruff, formato, pytest, `pip check`, frontend y E2E). |
| `tests/unit/test_integrity.py` | 6 | `tests/unit/test_integrity.py` | EQUIVALENT | Sin cambios; hashes de logs y detección de manipulación. |
| `tests/unit/test_inventory.py` | 7 | `tests/unit/test_inventory.py` | EQUIVALENT | Sin cambios; inventario como único punto de entrada. |
| `tests/unit/test_manifest.py` | 12 | `tests/unit/test_manifest.py` | EQUIVALENT | Sin cambios; esquema v1 y credenciales nunca aceptadas. |
| `tests/unit/test_manifest_v2.py` | 9 | `tests/unit/test_manifest_v2.py` | EQUIVALENT | Sin cambios; migración idempotente y no destructiva. |
| `tests/unit/test_model_evaluation.py` | 12 | `tests/unit/test_model_evaluation.py` | EQUIVALENT | Sin cambios; asignación por sesión, umbral y pesos con datos sintéticos. |
| `tests/unit/test_model_inference.py` | 10 | `tests/unit/test_model_inference.py` | EQUIVALENT | Sin cambios; inferencia y rechazo de bundles no confiables. |
| `tests/unit/test_model_links_providers.py` | 5 | `tests/unit/test_model_links_providers.py` | EQUIVALENT | Sin cambios; D-036. |
| `tests/unit/test_platform_windows.py` | 18 | `tests/unit/test_platform_windows.py` | EQUIVALENT | Sin cambios; confianza en fichero, bloqueo exclusivo y capacidades, con los mismos skips por plataforma. |
| `tests/unit/test_policy_engine.py` | 23 | `tests/unit/test_policy_engine.py`; `tests/unit/test_application_rules.py` | EQUIVALENT | Las 23 aserciones del motor siguen; la fachada de aplicación las ejercita además a través de la costura que consume la API y la consola. |
| `tests/unit/test_policy_ml_events.py` | 8 | `tests/unit/test_policy_ml_events.py` | EQUIVALENT | Sin cambios; reglas ML, umbral por regla y replay determinista. |
| `tests/unit/test_policy_store.py` | 9 | `tests/unit/test_policy_store.py`; `tests/unit/test_api_rules.py` | EQUIVALENT | El almacén sigue probado igual; la API de reglas conserva los estados 409/obsoleto que el cliente muestra. |
| `tests/unit/test_provenance.py` | 12 | `tests/unit/test_provenance.py` | EQUIVALENT | Sin cambios; procedencia exhaustiva por reglas de destino. |
| `tests/unit/test_quality.py` | 4 | `tests/unit/test_quality.py` | EQUIVALENT | Sin cambios; duplicados y rangos. |
| `tests/unit/test_routes.py` | 9 | `tests/unit/test_routes.py`; `tests/unit/test_api_contract.py` | EQUIVALENT | El contrato de rutas experimental sigue; el contrato OpenAPI publicado se comprueba además contra su instantánea. |
| `tests/unit/test_windows.py` | 14 | `tests/unit/test_windows.py` | EQUIVALENT | Sin cambios; ventanas retrospectivas sin fuga futura. |
| `tests/unit/test_zeek_parser.py` | 12 | `tests/unit/test_zeek_parser.py` | EQUIVALENT | Sin cambios; tipos, `unset`, separadores y errores con fichero/línea/campo. |

Totales del mapa (estado final, T17): **40/40 módulos** mapeados, **452/452 funciones** declaradas;
**36 EQUIVALENT**, **4 PARTIAL** (`test_dashboard_ui`, `test_dashboard_tour`,
`test_dashboard_services`, `test_dashboard_execution`), **0 LOST**.

Estado final tras la retirada: los módulos `dashboard_*` del baseline ya no existen como tales. Lo
que medía la capa de aplicación se conserva en pytest con el nombre de su responsabilidad
(`test_application_console.py`, `test_application_journal.py`, `test_application_execution_view.py`,
`test_dashboard_userns.py`); lo que medía el HTML o el motor de la consola heredada se sustituye por
la prueba del cliente equivalente (vitest) o el arnés de Chromium, o se retira con la justificación
de su fila. Ninguna aserción se ha silenciado ni saltado para cerrar el ticket.
