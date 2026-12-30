/**
 * @file core/i18n.js
 * @description Internacionalização leve zero-build (`pt-BR` padrão + `en`) com
 * bandeiras circulares em SVG inline (zero emojis, zero CDN externa, 100% CSP).
 */

export const IDIOMA_PADRAO = 'pt-BR';

export const IDIOMAS = Object.freeze([
  Object.freeze({ code: 'pt-BR', label: 'Português (Brasil)', short: 'PT' }),
  Object.freeze({ code: 'en', label: 'English (US)', short: 'EN' }),
]);

const CODIGOS_VALIDOS = new Set(IDIOMAS.map((i) => i.code));

const DICIONARIO_EN = Object.freeze({
  'search.placeholder': 'Search a city or street…',
  'search.go': 'Go',
  'search.aria': 'Search location',
  'top.coverage': 'Coverage',
  'top.roads': 'Roads',
  'top.barriers': 'Barriers',
  'top.settings_title': 'Settings (,)',
  'top.lang_aria': 'Change language',
  'route.title': 'Route',
  'route.distance': 'Distance',
  'route.time': 'Est. time',
  'route.turns': 'Turns',
  'route.overlap': 'Overlap',
  'route.diameter': 'Diameter',
  'route.climbing': 'Climbing',
  'route.on_streets': 'Est. on streets',
  'route.hide': 'Hide',
  'route.show': 'Show',
  'route.onboarding': 'New here? Test a Heart on real streets.',
  'route.try_heart': 'Try Heart',
  'route.edit_group': 'Edit route',
  'route.reverse': 'Reverse',
  'route.out_back': 'Out & back',
  'route.close_loop': 'Close loop',
  'route.remove_last': 'Remove last',
  'route.select': 'Select',
  'route.paint': 'Paint',
  'route.optimize': 'Optimize route (RPP)',
  'route.apply': 'Apply',
  'route.close': 'Close',
  'route.comfort': 'Comfort',
  'route.match': 'Match',
  'route.import_group': 'Import',
  'route.import_gpx': 'Route GPX',
  'route.import_image': 'Image / SVG',
  'route.opacity': 'Opacity',
  'route.trace': 'Trace shape',
  'route.remove': 'Remove',
  'route.cues': 'Turn-by-turn cues',
  'route.cues_empty': 'No turns yet. Draw a route to see cues.',
  'route.shortcuts': 'Shortcuts',
  'route.requests': 'Requests',
  'shapes.title': 'Shapes',
  'shapes.browse': 'Browse shapes, icons & lettering',
  'shapes.target': 'Target distance',
  'shapes.current': 'Current route',
  'shapes.diff': 'Difference',
  'shapes.match': 'Match',
  'shapes.stray': 'Avg stray',
  'shapes.corners': 'Corners',
  'shapes.spots_mixed': 'Streets ↔ Free & Spots',
  'shapes.mixed_label': 'Mixed mode (Pause jumps on streets)',
  'shapes.mixed_ratio': 'Min detour',
  'shapes.spots': 'Spots',
  'shapes.numbers': 'Numbers',
  'shapes.best_fit': 'Best fit',
  'shapes.align_grid': 'Align grid',
  'shapes.flip': 'Flip',
  'shapes.use_route': 'Use route',
  'shapes.remove': 'Remove shape',
  'spots.re_search': 'Re-search when map moves or shape changes',
  'spots.auto_open': 'Open automatically after drawing or new image',
  'dock.cycling': 'Cycling',
  'dock.walking': 'Walking',
  'dock.free': 'Free',
  'dock.pause': 'Pause',
  'dock.points': 'Points',
  'dock.pencil': 'Pencil',
  'dock.shape': 'Shape',
  'dock.export': 'Export',
  'export.title': 'Share & Export',
  'export.name': 'Route name',
  'export.huawei': 'Huawei / Watch Fit 3 preset (anchor corners)',
  'export.single_seg': 'Flatten pauses into 1 <trkseg>',
  'export.empty': 'Draw at least 2 points to export or share your route.',
  'export.jump_warn_title': 'Isolated pause/free vertices detected',
  'export.jump_warn_one':
    '1 vertex sits between consecutive straight/pause legs (amber ring). On the watch, turn Auto-Pause OFF and walk ~10–15 m (+0.01 km / 8–10 s) before pausing again so GPS logs it.',
  'export.jump_warn_many':
    '{n} vertices sit between consecutive straight/pause legs (amber rings). Turn Auto-Pause OFF and move ~10–15 m (+0.01 km / 8–10 s) at each one before pausing again to avoid 0-point drops.',
  'export.jump_warn_many_seq':
    '{n} vertices sit between consecutive straight/pause legs (up to {seq} in a row — amber rings). Turn Auto-Pause OFF and move ~10–15 m (+0.01 km / 8–10 s) at each one before pausing again to avoid losing corners.',
  'marker.isolated_jump':
    'Point {n}: between two pause/free legs. Walk ~10–15 m (+0.01 km) before pausing again.',
  'discovery.title': 'Shapes, Icons, Images & Lettering',
  'discovery.shapes': 'Shapes',
  'discovery.icons': 'Icons',
  'discovery.images': 'Images',
  'discovery.lettering': 'Lettering',
  'discovery.place_overlay': 'Place selected image on map overlay (toggle with Q / opacity)',
  'discovery.icon_placeholder': 'Search open-source icons (e.g. dinosaur, heart, cat)…',
  'discovery.image_placeholder': 'Search any term on Wikimedia Commons (e.g. dinosaur, flower)…',
  'discovery.silhouette_only': 'Prefer silhouettes / SVGs (best for tracing)',
  'discovery.outline': 'Outline',
  'discovery.solid': 'Solid',
  'discovery.more_images': 'Search in Images →',
  'discovery.search': 'Search',
  'discovery.spacing': 'Spacing',
  'discovery.any': 'Any',
  'sel.street': 'Street',
  'sel.free': 'Free',
  'sel.pause': 'Pause',
  'sel.reverse': 'Reverse',
  'sel.split': 'Split',
  'sel.keep_only': 'Keep only',
  'sel.delete': 'Delete',
  'sel.done': 'Done',
  'route.clean_noise': 'Clean noise',
  'shapes.search_area': 'Search area',
  'shapes.area_tight': 'Local (~1×)',
  'shapes.area_viewport': 'Current view',
  'shapes.area_wide': 'Wide (~2×)',
  'area.title': 'Drawing area (mask)',
  'area.fill': 'Fill',
  'area.erase': 'Eraser',
  'area.paint': 'Brush',
  'area.clear': 'Clear',
  'menu.title': 'Commands & shortcuts',
  'settings.title': 'Settings',
  'settings.search_placeholder': 'Search settings…',
  'settings.search_empty': 'No matching settings found.',
  'settings.group_route': 'Route preferences',
  'settings.follow_label': 'Follow your lines',
  'settings.group_stats': 'Your route',
  'settings.visible_stats': 'Visible stats',
  'settings.speed': 'Cruising speed (Cycling)',
  'settings.pace': 'Walking pace',
  'settings.arrows': 'Route arrows showing direction along the path',
  'settings.overlap_orange': 'Highlight repeated road segments in orange',
  'settings.group_drawing': 'Drawing & Spots',
  'settings.auto_open': 'Open Spots automatically after drawing or new image',
  'settings.auto_update': 'Re-search Spots automatically when map moves',
  'settings.group_units': 'Units & directions',
  'settings.language': 'Interface language',
  'settings.units': 'Distance units',
  'settings.wording': 'Directions wording',
  'settings.verbose': 'Verbose',
  'settings.brief': 'Brief',
  'settings.terse': 'Terse',
  'settings.revisits': 'Mark repeated turns with pass count (e.g. 2 of 3)',
  'settings.advanced_colors': 'Colors & map display',
  'settings.color_route': 'Route',
  'settings.color_drawing': 'Drawing mold',
  'settings.color_image': 'Tint image',
  'settings.color_coverage': 'Coverage',
  'settings.color_roads': 'Roads',
  'settings.color_barriers': 'Barriers',
  'settings.reset_one': 'Reset',
  'settings.scale_bar': 'Show scale bar',
  'settings.coords': 'Show cursor coordinates (lat, lng)',
  'settings.group_reset': 'Start over',
  'settings.reset_all': 'Reset settings…',
  'settings.reset_desc': 'Restores default preferences without erasing your route.',
  'settings.reset_confirm': 'Restore all defaults?',
  'settings.cancel': 'Cancel',
  'follow.level1': 'Comfort',
  'follow.level2': 'Balanced',
  'follow.level3': 'Match',
  'follow.desc1': 'Prefers quieter, smoother paths even when they detour from your sketch.',
  'follow.desc2': 'Balances clean streets with staying close to your drawn shape.',
  'follow.desc3': 'Follows your drawing as tightly as streets allow, accepting tighter turns.',
  'omni.icons_of': 'Icons of "{q}"',
  'omni.lettering_of': 'Lettering "{q}"',
  'omni.places': 'Places',
  'omni.my_location': 'My location',
  'omni.recent': 'Recent',
  'omni.clear_all': 'Clear all',
  'omni.ideas': 'Try one of these',
  'idea.coracao': 'Heart',
  'idea.estrela': 'Star',
  'idea.circulo': 'Circle',
  'idea.horse': 'Horse',
  'idea.dinosaur': 'Dinosaur',
  'idea.whale': 'Whale',
  'idea.elephant': 'Elephant',
  'layer.imagem': 'Image',
  'layer.desenho': 'Drawing',
  'layer.rota': 'Route',
  'layer.hidden_toast': '{label} hidden — click icon or press {key} to show.',
  'layer.all_shown': 'All overlays shown.',
  'layer.all_hidden': 'All overlays hidden.',
  'layer.all_hidden_hint': 'All overlays hidden — press A to restore.',
  'layer.all_centered': 'All overlays shown and centered.',
  'layer.solo': 'Showing only {label} (Shift+{key} restores all).',
  'cue.turn_verbose': 'Turn {ang}° on street{rep}',
  'cue.turn_brief': 'Turn {ang}°{rep}',
  'cue.turn_terse': '{ang}°{rep}',
  'cue.pass_suffix': ' ({n} of {total})',
  'banner.calculating': 'Calculating…',
  'banner.unavailable': 'Unavailable',
  'banner.partial': ' (partial)',
  'toast.cleared': 'Drawing cleared.',
  'toast.undo': 'Undo',
  'toast.restored': 'Drawing restored.',
  'toast.nothing_clear': 'Nothing to clear.',
  'toast.undone': 'Last step undone.',
  'toast.nothing_undo': 'Nothing to undo.',
  'toast.redone': 'Step redone.',
  'toast.nothing_redo': 'Nothing to redo.',
  'toast.reversed': 'Route direction reversed.',
  'toast.need_2_reverse': 'Draw at least 2 points to reverse.',
  'toast.out_back': 'Return leg added (Out & back)!',
  'toast.loop_closed': 'Loop closed!',
  'toast.removed_last': 'Last point removed.',
  'toast.nothing_remove': 'No point to remove.',
  'toast.locating': 'Finding your location…',
  'toast.loc_denied': 'Location permission denied or unavailable.',
  'toast.loc_unavail': 'Geolocation is unavailable in this browser.',
  'toast.pause_on': 'Pause mode ON — next click draws a dashed jump (press P to exit).',
  'toast.pause_off': 'Pause mode OFF — back to street routing.',
  'toast.units_km': 'Units switched to kilometers / meters.',
  'toast.units_mi': 'Units switched to miles / feet.',
  'toast.addr_missing': 'Address not found. Try adding a city or search Icons/Lettering.',
  'ctx.add_point': 'Add point here',
  'ctx.add_free': 'Add straight point (Free)',
  'ctx.add_pause': 'Add pause jump',
  'ctx.copy': 'Copy {coords}',
  'ctx.osm': 'Open in OpenStreetMap',
  'ctx.streetview': 'Open in Google Street View',
  'title.vis_img': 'Show/hide Image (Q · Shift+Q solo)',
  'title.vis_draw': 'Show/hide Drawing (W · Shift+W solo)',
  'title.vis_route': 'Show/hide Route (E · Shift+E solo)',
  'title.coverage': 'Show/hide navigable street coverage (C)',
  'title.roads': 'Show/hide roads layer (R)',
  'title.barriers': 'Show/hide barriers layer (B)',
  'title.pause':
    'Pause: gray dashed straight jump (pause/resume watch), excluded from active distance and exported as separate GPX segment',
  'status.searching': 'Searching address…',
});

const DICIONARIO_PT = Object.freeze({
  'search.placeholder': 'Buscar cidade, rua ou forma…',
  'search.go': 'Ir',
  'search.aria': 'Buscar local ou forma',
  'top.coverage': 'Cobertura',
  'top.roads': 'Ruas',
  'top.barriers': 'Barreiras',
  'top.settings_title': 'Configurações (,)',
  'top.lang_aria': 'Mudar idioma',
  'route.title': 'Rota',
  'route.distance': 'Distância',
  'route.time': 'Tempo est.',
  'route.turns': 'Curvas',
  'route.overlap': 'Sobreposição',
  'route.diameter': 'Diâmetro',
  'route.climbing': 'Subida',
  'route.on_streets': 'Est. nas ruas',
  'route.hide': 'Ocultar',
  'route.show': 'Mostrar',
  'route.onboarding': 'Começando? Teste um Coração nas ruas.',
  'route.try_heart': 'Testar Coração',
  'route.edit_group': 'Editar rota',
  'route.reverse': 'Inverter',
  'route.out_back': 'Ida e volta',
  'route.close_loop': 'Fechar loop',
  'route.remove_last': 'Remover últ.',
  'route.select': 'Selecionar',
  'route.paint': 'Pintar',
  'route.optimize': 'Otimizar rota (RPP)',
  'route.apply': 'Aplicar',
  'route.close': 'Fechar',
  'route.comfort': 'Conforto',
  'route.match': 'Fidelidade',
  'route.import_group': 'Importar',
  'route.import_gpx': 'Rota GPX',
  'route.import_image': 'Imagem / SVG',
  'route.opacity': 'Opacidade',
  'route.trace': 'Vetorizar',
  'route.remove': 'Remover',
  'route.cues': 'Instruções de curva',
  'route.cues_empty': 'Sem curvas ainda. Desenhe uma rota para ver.',
  'route.shortcuts': 'Atalhos',
  'route.requests': 'Requisições',
  'shapes.title': 'Formas',
  'shapes.browse': 'Explorar formas, ícones e letras',
  'shapes.target': 'Distância alvo',
  'shapes.current': 'Rota atual',
  'shapes.diff': 'Diferença',
  'shapes.match': 'Encaixe',
  'shapes.stray': 'Desvio méd.',
  'shapes.corners': 'Cantos',
  'shapes.spots_mixed': 'Ruas ↔ Livre e Spots',
  'shapes.mixed_label': 'Modo misto (saltos Pausa nas ruas)',
  'shapes.mixed_ratio': 'Desvio mín.',
  'shapes.spots': 'Spots',
  'shapes.numbers': 'Números',
  'shapes.best_fit': 'Melhor local',
  'shapes.align_grid': 'Alinhar grade',
  'shapes.flip': 'Espelhar',
  'shapes.use_route': 'Usar rota',
  'shapes.remove': 'Remover forma',
  'spots.re_search': 'Rebuscar ao mover o mapa ou alterar a forma',
  'spots.auto_open': 'Abrir automaticamente ao desenhar ou importar',
  'dock.cycling': 'Ciclismo',
  'dock.walking': 'Caminhada',
  'dock.free': 'Livre',
  'dock.pause': 'Pausa',
  'dock.points': 'Pontos',
  'dock.pencil': 'Lápis',
  'dock.shape': 'Forma',
  'dock.export': 'Exportar',
  'export.title': 'Compartilhar e Exportar',
  'export.name': 'Nome da rota',
  'export.huawei': 'Preset Huawei / Watch Fit 3 (ancorar cantos)',
  'export.single_seg': 'Unir pausas em 1 <trkseg>',
  'export.empty': 'Desenhe pelo menos 2 pontos para exportar ou compartilhar.',
  'export.jump_warn_title': 'Vértices isolados entre pausas/retas livres',
  'export.jump_warn_one':
    '1 vértice fica entre duas retas livres/pausas seguidas (anel âmbar). No relógio, desligue o Auto-Pause e ande ~10–15 m (+0,01 km / 8–10 s) antes de pausar novamente para garantir o registro GPS.',
  'export.jump_warn_many':
    '{n} vértices ficam entre retas livres/pausas seguidas (anéis âmbar). Desligue o Auto-Pause e ande ~10–15 m (+0,01 km / 8–10 s) em cada um antes de pausar de novo para evitar perda de pontos.',
  'export.jump_warn_many_seq':
    '{n} vértices ficam entre retas livres/pausas seguidas (até {seq} consecutivos — anéis âmbar). Desligue o Auto-Pause e ande ~10–15 m (+0,01 km / 8–10 s) em cada um antes de pausar de novo para não perder pontas.',
  'marker.isolated_jump':
    'Ponto {n}: entre duas retas livres/pausas. Ande ~10–15 m (+0,01 km) antes de pausar de novo.',
  'discovery.title': 'Formas, Ícones, Imagens e Letreiro',
  'discovery.shapes': 'Formas',
  'discovery.icons': 'Ícones',
  'discovery.images': 'Imagens',
  'discovery.lettering': 'Letreiro',
  'discovery.place_overlay': 'Colocar imagem de referência no mapa ao selecionar (Q / opacidade)',
  'discovery.icon_placeholder': 'Buscar ícones livres (ex.: dinossauro, heart, cat)…',
  'discovery.image_placeholder': 'Buscar qualquer termo (ex.: dinossauro, flor, mapa)…',
  'discovery.silhouette_only': 'Preferir silhuetas / SVG (melhor para vetorizar)',
  'discovery.outline': 'Contorno',
  'discovery.solid': 'Sólido',
  'discovery.more_images': 'Buscar em Imagens →',
  'discovery.search': 'Buscar',
  'discovery.spacing': 'Espaçamento',
  'discovery.any': 'Todos',
  'sel.street': 'Rua',
  'sel.free': 'Livre',
  'sel.pause': 'Pausa',
  'sel.reverse': 'Inverter',
  'sel.split': 'Dividir',
  'sel.keep_only': 'Manter só',
  'sel.delete': 'Excluir',
  'sel.done': 'Concluir',
  'route.clean_noise': 'Limpar ruído',
  'shapes.search_area': 'Área de busca',
  'shapes.area_tight': 'Bairro (~1×)',
  'shapes.area_viewport': 'Vista atual',
  'shapes.area_wide': 'Ampla (~2×)',
  'area.title': 'Área de desenho (máscara)',
  'area.fill': 'Preencher',
  'area.erase': 'Borracha',
  'area.paint': 'Pincel',
  'area.clear': 'Limpar',
  'menu.title': 'Comandos e atalhos',
  'settings.title': 'Configurações',
  'settings.search_placeholder': 'Buscar configurações…',
  'settings.search_empty': 'Nenhuma configuração encontrada.',
  'settings.group_route': 'Preferências de rota',
  'settings.follow_label': 'Seguir seu desenho',
  'settings.group_stats': 'Sua rota',
  'settings.visible_stats': 'Métricas visíveis',
  'settings.speed': 'Velocidade média (Ciclismo)',
  'settings.pace': 'Ritmo de caminhada',
  'settings.arrows': 'Setas mostrando o sentido da rota',
  'settings.overlap_orange': 'Destacar trechos repetidos em laranja',
  'settings.group_drawing': 'Desenho e Spots',
  'settings.auto_open': 'Abrir Spots automaticamente ao desenhar ou importar',
  'settings.auto_update': 'Rebuscar Spots automaticamente ao mover o mapa',
  'settings.group_units': 'Unidades e idioma',
  'settings.language': 'Idioma da interface',
  'settings.units': 'Unidades de distância',
  'settings.wording': 'Estilo das instruções',
  'settings.verbose': 'Completo',
  'settings.brief': 'Curto',
  'settings.terse': 'Direto',
  'settings.revisits': 'Marcar curvas repetidas com contagem (ex.: 2 de 3)',
  'settings.advanced_colors': 'Cores e exibição do mapa',
  'settings.color_route': 'Rota',
  'settings.color_drawing': 'Molde do desenho',
  'settings.color_image': 'Tingir imagem',
  'settings.color_coverage': 'Cobertura',
  'settings.color_roads': 'Ruas',
  'settings.color_barriers': 'Barreiras',
  'settings.reset_one': 'Resetar',
  'settings.scale_bar': 'Mostrar barra de escala',
  'settings.coords': 'Mostrar coordenadas do cursor (lat, lng)',
  'settings.group_reset': 'Recomeçar',
  'settings.reset_all': 'Restaurar configurações…',
  'settings.reset_desc': 'Volta às preferências padrão sem apagar sua rota.',
  'settings.reset_confirm': 'Restaurar todos os padrões?',
  'settings.cancel': 'Cancelar',
  'follow.level1': 'Conforto',
  'follow.level2': 'Equilíbrio',
  'follow.level3': 'Fidelidade',
  'follow.desc1': 'Prefere ruas mais calmas e suaves mesmo desviando do esboço.',
  'follow.desc2': 'Equilibra boas vias com fidelidade ao formato desenhado.',
  'follow.desc3': 'Segue o desenho o mais perto possível, mesmo com mais curvas.',
  'omni.icons_of': 'Ícones de "{q}"',
  'omni.lettering_of': 'Letreiro "{q}"',
  'omni.places': 'Lugares',
  'omni.my_location': 'Minha localização',
  'omni.recent': 'Recentes',
  'omni.clear_all': 'Limpar tudo',
  'omni.ideas': 'Experimente uma destas',
  'idea.coracao': 'Coração',
  'idea.estrela': 'Estrela',
  'idea.circulo': 'Círculo',
  'idea.horse': 'Cavalo',
  'idea.dinosaur': 'Dinossauro',
  'idea.whale': 'Baleia',
  'idea.elephant': 'Elefante',
  'layer.imagem': 'Imagem',
  'layer.desenho': 'Desenho',
  'layer.rota': 'Rota',
  'layer.hidden_toast': '{label} oculta — clique no ícone ou pressione {key} para mostrar.',
  'layer.all_shown': 'Todas as camadas visíveis.',
  'layer.all_hidden': 'Todas as camadas ocultas.',
  'layer.all_hidden_hint': 'Camadas ocultas — pressione A para restaurar.',
  'layer.all_centered': 'Camadas visíveis e centralizadas.',
  'layer.solo': 'Mostrando apenas {label} (Shift+{key} restaura todas).',
  'cue.turn_verbose': 'Vire {ang}° na rua{rep}',
  'cue.turn_brief': 'Curva {ang}°{rep}',
  'cue.turn_terse': '{ang}°{rep}',
  'cue.pass_suffix': ' ({n} de {total})',
  'banner.calculating': 'Calculando…',
  'banner.unavailable': 'Indisponível',
  'banner.partial': ' (parcial)',
  'toast.cleared': 'Desenho limpo.',
  'toast.undo': 'Desfazer',
  'toast.restored': 'Desenho restaurado.',
  'toast.nothing_clear': 'Nada para limpar.',
  'toast.undone': 'Último passo desfeito.',
  'toast.nothing_undo': 'Nada para desfazer.',
  'toast.redone': 'Passo refeito.',
  'toast.nothing_redo': 'Nada para refazer.',
  'toast.reversed': 'Sentido da rota invertido.',
  'toast.need_2_reverse': 'Desenhe pelo menos 2 pontos para inverter.',
  'toast.out_back': 'Retorno adicionado (ida e volta)!',
  'toast.loop_closed': 'Loop fechado!',
  'toast.removed_last': 'Último ponto removido.',
  'toast.nothing_remove': 'Nenhum ponto para remover.',
  'toast.locating': 'Localizando…',
  'toast.loc_denied': 'Permissão de localização negada ou indisponível.',
  'toast.loc_unavail': 'Geolocalização indisponível neste navegador.',
  'toast.pause_on': 'Modo Pausa ativo — próximo clique cria salto tracejado (P para sair).',
  'toast.pause_off': 'Modo Pausa desativado — voltando às ruas.',
  'toast.units_km': 'Unidades alteradas para quilômetros / metros.',
  'toast.units_mi': 'Unidades alteradas para milhas / pés.',
  'toast.addr_missing': 'Endereço não encontrado. Inclua a cidade ou busque Ícones/Letreiro.',
  'ctx.add_point': 'Adicionar ponto aqui',
  'ctx.add_free': 'Adicionar linha reta (Livre)',
  'ctx.add_pause': 'Adicionar salto de pausa',
  'ctx.copy': 'Copiar {coords}',
  'ctx.osm': 'Abrir no OpenStreetMap',
  'ctx.streetview': 'Abrir no Google Street View',
  'title.vis_img': 'Mostrar/ocultar Imagem (Q · Shift+Q só ela)',
  'title.vis_draw': 'Mostrar/ocultar Desenho (W · Shift+W só ele)',
  'title.vis_route': 'Mostrar/ocultar Rota (E · Shift+E só ela)',
  'title.coverage': 'Mostrar/ocultar cobertura de ruas (C)',
  'title.roads': 'Mostrar/ocultar camada de ruas (R)',
  'title.barriers': 'Mostrar/ocultar barreiras (B)',
  'title.pause':
    'Pausa: salto reto tracejado cinza (pausar/despausar relógio), fora da distância ativa e em segmento separado no GPX',
  'status.searching': 'Buscando endereço…',
});

const DICIONARIOS = Object.freeze({
  'pt-BR': DICIONARIO_PT,
  en: DICIONARIO_EN,
});

let idiomaAtual = IDIOMA_PADRAO;

export function normalizarIdioma(code) {
  return CODIGOS_VALIDOS.has(code) ? code : IDIOMA_PADRAO;
}

export function getIdioma() {
  return idiomaAtual;
}

export function setIdioma(code) {
  idiomaAtual = normalizarIdioma(code);
  return idiomaAtual;
}

export function obterInfoIdioma(code = idiomaAtual) {
  const norm = normalizarIdioma(code);
  return IDIOMAS.find((i) => i.code === norm) || IDIOMAS[0];
}

/**
 * Traduz uma chave com substituição `{var}` e fallback garantido para `pt-BR`.
 * @param {string} chave
 * @param {Record<string, string|number>} [vars]
 * @param {string} [lang]
 * @returns {string}
 */
export function t(chave, vars = null, lang = idiomaAtual) {
  const dic = DICIONARIOS[normalizarIdioma(lang)] || DICIONARIO_PT;
  let texto = dic[chave] ?? DICIONARIO_PT[chave] ?? DICIONARIO_EN[chave] ?? chave;
  if (vars && typeof vars === 'object') {
    for (const [k, v] of Object.entries(vars)) {
      texto = texto.replaceAll(`{${k}}`, String(v));
    }
  }
  return texto;
}

function elSvg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/**
 * Gera uma bandeira circular vetorial inline (zero emojis, zero imagem externa).
 * @param {'pt-BR'|'en'} code
 * @param {string} [cls='bandeira-svg']
 * @returns {SVGSVGElement}
 */
export function criarSvgBandeira(code, cls = 'bandeira-svg') {
  const norm = normalizarIdioma(code);
  const clipId = `clip-flag-${norm.replace(/[^a-z0-9]/gi, '')}-${Math.random().toString(36).slice(2, 7)}`;
  const svg = elSvg('svg', {
    viewBox: '0 0 24 24',
    class: cls,
    'aria-hidden': 'true',
  });
  const defs = elSvg('defs');
  const clip = elSvg('clipPath', { id: clipId });
  clip.appendChild(elSvg('circle', { cx: 12, cy: 12, r: 11.5 }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  const g = elSvg('g', { 'clip-path': `url(#${clipId})` });
  if (norm === 'pt-BR') {
    g.appendChild(elSvg('rect', { width: 24, height: 24, fill: '#009b3a' }));
    g.appendChild(elSvg('polygon', { points: '12,3.5 21.5,12 12,20.5 2.5,12', fill: '#fedf00' }));
    g.appendChild(elSvg('circle', { cx: 12, cy: 12, r: 4.7, fill: '#002776' }));
    g.appendChild(
      elSvg('path', {
        d: 'M7.5 11.2 Q12 9.8 16.5 12.6',
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': 1.25,
      }),
    );
  } else {
    g.appendChild(elSvg('rect', { width: 24, height: 24, fill: '#ffffff' }));
    for (let i = 0; i < 7; i += 1) {
      g.appendChild(elSvg('rect', { x: 0, y: i * 3.43, width: 24, height: 1.72, fill: '#b22234' }));
    }
    g.appendChild(elSvg('rect', { x: 0, y: 0, width: 12, height: 12, fill: '#3c3b6e' }));
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        g.appendChild(
          elSvg('circle', { cx: 2.2 + c * 3.6, cy: 2.4 + r * 3.6, r: 0.75, fill: '#ffffff' }),
        );
      }
    }
  }
  svg.appendChild(g);
  svg.appendChild(
    elSvg('circle', {
      cx: 12,
      cy: 12,
      r: 11.5,
      fill: 'none',
      stroke: 'rgba(18,23,22,0.16)',
      'stroke-width': 0.8,
    }),
  );
  return svg;
}

/**
 * Aplica o idioma ativo em todos os nós anotados com `data-i18n*`.
 * @param {ParentNode} [root=document]
 */
export function aplicarI18n(root = document) {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = idiomaAtual;
  }
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    const val = t(el.dataset.i18n);
    if (val) el.textContent = val;
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
    el.setAttribute('placeholder', t(el.dataset.i18nPlaceholder));
  });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => {
    el.setAttribute('title', t(el.dataset.i18nTitle));
  });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
    el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel));
  });

  const btnIdioma = root.getElementById?.('btn-idioma') ?? document.getElementById('btn-idioma');
  if (btnIdioma) {
    const info = obterInfoIdioma(idiomaAtual);
    btnIdioma.replaceChildren(criarSvgBandeira(info.code, 'bandeira-svg'));
    btnIdioma.title = info.label;
    btnIdioma.setAttribute('aria-label', `${t('top.lang_aria')}: ${info.label}`);
  }
}
