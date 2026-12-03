# DEYE Power Flow Card

Carte Lovelace personnalisée pour Home Assistant, représentant les flux d'un onduleur hybride DEYE : réseau, charges GRID et LOAD, batterie, production AC sur GEN et MPPT DC.

## Installation via HACS

[![Open your Home Assistant instance and add this repository to HACS](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=florianroulet&repository=deye-power-flow-card-repo&category=plugin)

## Installation manuelle

1. Copier `deye-power-flow-card.js` dans `/config/www/`.
2. Dans Home Assistant, ajouter une ressource de type **Module JavaScript** : `/local/deye-power-flow-card.js?v=1`.
3. Ajouter une carte manuelle et coller le contenu de `deye-power-flow-card.yaml`.
4. Adapter les identifiants d'entités à votre installation.

## Configuration

Le YAML fourni est un exemple issu de l'installation d'origine. La capacité nominale de batterie est exprimée en kWh. `show_dc: true` force l'affichage DC, `false` le masque ; sans cette option, l'affichage est automatique lorsque les MPPT produisent.

La convention attendue est une puissance réseau positive en importation et une puissance batterie positive en décharge. La puissance des charges GRID est estimée par différence entre le compteur externe et le port GRID ; elle est masquée en cas de W04 ou de mesure indisponible. La carte ne pilote pas l'onduleur.

## État du projet

Version initiale, installation manuelle uniquement. Le rendu et les mesures restent à valider dans Home Assistant.
