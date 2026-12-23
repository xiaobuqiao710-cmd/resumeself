import { brandIcon } from '../../lib/brand';
import { readSavedSkin, type SkinId } from '../../lib/skins';
import React from 'react';

export function BrandMark({skin = readSavedSkin()}: {skin?: SkinId}) {
  return <img className="brand-mark" src={brandIcon(skin)} width="37" height="37" alt="" />;
}

export function Brand({skin}: {skin?: SkinId}) {
  return <>
    <BrandMark skin={skin} />
    <span className="brand__name">ResumeSelf</span>
  </>;
}
