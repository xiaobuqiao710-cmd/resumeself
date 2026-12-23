import { brandIcon } from '../../lib/brand';
import React, { useState } from 'react';
import { Modal, Button } from './Kit';
import { Icon } from './Icon';
import { cn } from '../../lib/util';
import { SKINS, skinDef, type SkinDef } from '../../lib/skins';
import { useStore } from '../../store/store';

const groups = [
  { title: '彩色液态玻璃', skins: SKINS.filter(s => s.design) },
  { title: '原版极光', skins: SKINS.filter(s => s.skin === 'aurora') },
  { title: '其他皮肤', skins: SKINS.filter(s => !s.design && s.skin !== 'aurora') },
];

// 缩略图直接读取每套皮肤的变量，不随当前文档的明暗切换。
function SkinPreview({ item, active }: { item: SkinDef; active: boolean }) {
  return (
    <div className="skpv" data-skin={item.skin} data-theme={item.theme} data-design={item.design} aria-hidden="true">
      {active && <span className="skpv__on"><Icon name="check" size={11} />使用中</span>}
      <div className="skpv__side">
        <img className="skpv__logo" src={brandIcon(item.id)} alt="" />
        {['70', '55', '70'].map((size, i) => (
          <div className="skpv__navrow" key={i}>
            <i className="skpv__navdot" /><span className={'skpv__line skpv__w' + size} />
          </div>
        ))}
      </div>
      <div className="skpv__main">
        <div className="skpv__head"><span className="skpv__h" /><span className="skpv__pill" /></div>
        <div className="skpv__row">
          {[0, 1].map(i => (
            <div className="skpv__card" key={i}>
              <span className="skpv__line" /><span className="skpv__line skpv__line--sm" />
            </div>
          ))}
        </div>
        <div className="skpv__foot"><span className="skpv__line skpv__line--sm skpv__w85" /></div>
      </div>
    </div>
  );
}

export function SkinMarket({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { skin, setSkin, userId } = useStore();
  const [group, select] = useState(0);
  const current = skinDef(skin);
  return (
    <Modal open={open} onClose={onClose} icon="palette" title="皮肤市场" wide
      footer={<>
        <span className="skmkt__current" aria-live="polite">当前使用 <b>{current.name}</b></span>
        <Button variant="primary" onClick={onClose}>完成</Button>
      </>}>
      <div className="skmkt__groups" role="group" aria-label="皮肤分类">
        {groups.map(({ title }, index) => (
          <button type="button" key={title} onClick={() => select(index)} aria-pressed={index === group}>{title}</button>
        ))}
      </div>
      <p className="skmkt__hint">
        {userId === 'demo' ? '点击切换皮肤。演示模式下刷新即还原。' : '点击即应用，选择会随账号同步。换肤不影响求职记录。'}
      </p>
      <div className="skmkt" role="group" aria-label={groups[group].title}>
        {groups[group].skins.map(item => {
          const active = item.id === skin;
          return (
            <button key={item.id} type="button" data-skin-id={item.id}
              className={cn('skmkt__card', active && 'skmkt__card--on')}
              onClick={() => { if (!active) setSkin(item.id); }} aria-pressed={active}
              aria-label={item.name} title={active ? item.name + '（使用中）' : '换成' + item.name}>
              <SkinPreview item={item} active={active} />
              <div className="skmkt__meta">
                <div className="skmkt__name">
                  {item.design && <span className="skmkt__letter">{item.design}</span>}
                  {item.name}
                  <span className="skmkt__dots" aria-hidden="true">
                    {item.swatch.map(color => <i key={color} className="skmkt__dot" style={{ background: color }} />)}
                  </span>
                </div>
                <div className="skmkt__sub">{item.sub}</div>
              </div>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

export default SkinMarket;
