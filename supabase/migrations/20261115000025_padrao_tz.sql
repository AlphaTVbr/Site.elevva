-- "TZ" é um produto próprio (ainda não cadastrado no catálogo), diferente de TZ Gold, Tirzec e Tirzedral.
update arremate_padroes set instrucoes = replace(instrucoes,
  'Conhecidos: Glu = Gluconex; land/Land = Lipoland; TG = TG; Tirzec = Tirzec; "TZ Gold" é um produto diferente de "TZ". Para outras abreviações (ex.: "TZ", "kss")',
  'Conhecidos: Glu = Gluconex; land/Land = Lipoland; TG = TG; Tirzec = Tirzec; TZ = produto "TZ" (próprio, NÃO é Tirzedral, Tirzec nem TZ Gold); "TZ Gold" é outro produto. Para outras abreviações (ex.: "kss")')
where nome = 'Padrão 2';
update arremate_padroes set instrucoes = replace(instrucoes,
  'TZ Gold/T2 Gold = TZ Gold.',
  'TZ Gold/T2 Gold = TZ Gold; "TZ" sozinho é outro produto ("TZ"), diferente de TZ Gold, Tirzec e Tirzedral.')
where nome = 'Padrão 1';

-- "Land" separado de Lipoland (como no resumo do ADM de 14/11)
update arremate_padroes set instrucoes = replace(instrucoes, 'Lipoland/Lipalond/Land = Lipoland', 'Lipoland/Lipalond = Lipoland; "Land" é um item separado ("Land") quando existir na dinâmica, senão Lipoland') where nome = 'Padrão 1';
update arremate_padroes set instrucoes = replace(instrucoes, 'land/Land = Lipoland', '"Land" = item "Land" quando existir na dinâmica, senão Lipoland') where nome = 'Padrão 2';

-- correção do ADM: Land é abreviação de Lipoland; RT é um produto novo
update arremate_padroes set instrucoes = replace(instrucoes,
  'Lipoland/Lipalond = Lipoland; "Land" é um item separado ("Land") quando existir na dinâmica, senão Lipoland',
  'Lipoland/Lipalond/Land = Lipoland (Land é abreviação de Lipoland, não é outro produto); RT = produto "RT" (próprio)') where nome = 'Padrão 1';
update arremate_padroes set instrucoes = replace(instrucoes,
  '"Land" = item "Land" quando existir na dinâmica, senão Lipoland',
  'land/Land = Lipoland (abreviação, não é outro produto); RT = produto "RT" (próprio)') where nome = 'Padrão 2';
