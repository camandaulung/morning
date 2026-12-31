const { test, expect } = require('@playwright/test');

const desktopViewports = [
  { name: '14-inch laptop', width: 1366, height: 768 },
  { name: '22-inch FHD monitor', width: 1920, height: 1080 },
  { name: '27-inch QHD monitor', width: 2560, height: 1440 }
];

async function waitForDigest(page) {
  await page.goto('/');
  await expect(page.locator('[data-story-id]').first()).toBeVisible();
}

for (const viewport of desktopViewports) {
  test(`${viewport.name} keeps the desktop briefing dashboard`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await waitForDigest(page);

    await expect(page.locator('#archive-pane')).toBeVisible();
    await expect(page.locator('#feed-pane')).toBeVisible();
    await expect(page.locator('.story-hero')).toBeVisible();
    await expect(page.locator('.story-primary')).toHaveCount(2);
    await expect(page.locator('#reader-pane')).not.toBeInViewport();
    await expect(page.locator('#reader-pane')).toHaveAttribute('aria-hidden', 'true');
    await expect(page.locator('#nav-toggle')).toBeHidden();

    const metrics = await page.evaluate(() => {
      const shell = document.querySelector('.app-shell');
      const style = getComputedStyle(shell);
      return {
        viewportWidth: window.innerWidth,
        documentWidth: document.documentElement.scrollWidth,
        shellWidth: shell.getBoundingClientRect().width,
        columns: style.gridTemplateColumns.split(' ').filter(Boolean).length,
        display: style.display
      };
    });

    expect(metrics.viewportWidth).toBe(viewport.width);
    expect(metrics.documentWidth).toBeLessThanOrEqual(viewport.width);
    expect(metrics.shellWidth).toBeGreaterThan(1100);
    expect(metrics.columns).toBe(2);
    expect(metrics.display).toBe('grid');

    await expect(page.locator('.story-card').first()).toBeVisible();
  });
}

test('dashboard hierarchy opens a single detail sheet without reordering stories', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await waitForDigest(page);

  const feedRows = page.locator('[data-story-id]');
  const firstTitle = (await feedRows.first().locator('.story-title').textContent()).trim();
  await feedRows.first().click();
  await expect(page.locator('#reader-pane')).toHaveClass(/open/);
  await expect(page.locator('[data-reader-article]:visible')).toHaveCount(1);
  await expect(page.locator('[data-reader-primary]')).toHaveCount(1);
  await expect(feedRows.first()).toHaveClass(/read/);
  await expect(feedRows.first()).toHaveAttribute('aria-label', /Đã đọc$/);
  await expect(feedRows.nth(1)).not.toHaveClass(/read/);
  await page.locator('[data-close-reader]').click();
  await expect(page.locator('[data-story-id]').first().locator('.story-title')).toHaveText(firstTitle);
});

test('top briefing slots diversify topics without displacing the lead story', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await waitForDigest(page);

  const result = await page.evaluate(() => {
    const make = (id, topicField) => ({ id, topicField, isHot: false, detail: '' });
    const ranked = rankDashboardItems([
      make('v1', 'vietnam'), make('v2', 'vietnam'), make('v3', 'vietnam'),
      make('f1', 'finance'), make('f2', 'finance'),
      make('t1', 'tech'), make('t2', 'tech'), make('l1', 'lifestyle')
    ]);
    const singleTopic = rankDashboardItems([make('v1', 'vietnam'), make('v2', 'vietnam'), make('v3', 'vietnam')]);
    return {
      ids: ranked.map(item => item.id),
      topics: ranked.slice(0, 6).map(item => item.topicField),
      singleTopicIds: singleTopic.map(item => item.id)
    };
  });
  const topTopics = result.topics;
  const counts = topTopics.reduce((result, topic) => {
    result[topic] = (result[topic] || 0) + 1;
    return result;
  }, {});

  expect(result.ids[0]).toBe('v1');
  expect(new Set(topTopics).size).toBeGreaterThanOrEqual(3);
  expect(Math.max(...Object.values(counts))).toBeLessThanOrEqual(2);
  expect(result.singleTopicIds).toEqual(['v1', 'v2', 'v3']);
});

test('mobile uses list-to-reader without horizontal overflow', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await waitForDigest(page);

  await expect(page.locator('#nav-toggle')).toBeVisible();
  await expect(page.locator('#archive-pane')).not.toBeInViewport();
  await expect(page.locator('#reader-pane')).not.toBeInViewport();
  await expect(page.locator('#archive-pane')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#archive-pane')).toHaveAttribute('inert', '');
  await expect(page.locator('#reader-pane')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#reader-pane')).toHaveAttribute('inert', '');

  await page.locator('#nav-toggle').click();
  await expect(page.locator('#archive-pane')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('#archive-pane')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#archive-pane')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#feed-pane')).toHaveAttribute('inert', '');
  await expect(page.locator('.topbar')).toHaveAttribute('inert', '');
  await page.locator('#nav-close').click();
  await expect(page.locator('#nav-toggle')).toBeFocused();
  await expect(page.locator('#feed-pane')).not.toHaveAttribute('inert', '');

  await page.locator('#nav-toggle').click();
  await page.locator('.topic-nav-link').first().click();
  await expect(page.locator('#archive-pane')).toHaveAttribute('inert', '');
  await expect(page.locator('#nav-toggle')).toBeFocused();

  const firstStory = page.locator('[data-story-id]').first();
  await firstStory.click();
  await expect(page.locator('#reader-pane')).toHaveClass(/open/);
  await expect(page.locator('[data-close-reader]')).toBeVisible();
  await expect(page.locator('#reader-pane')).toHaveAttribute('aria-modal', 'true');
  await expect(page.locator('#reader-pane')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('#reader-pane')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#feed-pane')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#feed-pane')).toHaveAttribute('inert', '');

  const metrics = await page.evaluate(() => ({
    viewportWidth: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth
  }));
  expect(metrics.documentWidth).toBeLessThanOrEqual(metrics.viewportWidth);

  await page.locator('[data-close-reader]').click();
  await expect(page.locator('#reader-pane')).not.toHaveClass(/open/);
  await expect(page.locator('#reader-pane')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#reader-pane')).toHaveAttribute('inert', '');
  await expect(page.locator('#feed-pane')).toHaveAttribute('aria-hidden', 'false');
  await expect(firstStory).toBeFocused();
});

test('resizing out of archive overlay mode keeps the detail sheet closed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await waitForDigest(page);
  await page.locator('#nav-toggle').click();

  await page.setViewportSize({ width: 1366, height: 768 });
  await expect(page.locator('#archive-pane')).toHaveAttribute('aria-hidden', 'false');
  await expect(page.locator('#archive-pane')).not.toHaveAttribute('inert', '');
  await expect(page.locator('#reader-pane')).toHaveAttribute('aria-hidden', 'true');
  await expect(page.locator('#reader-pane')).toHaveAttribute('inert', '');
});

test('editorial ranking stays stable after marking stories read', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);
  const titleBefore = (await page.locator('.story-hero .story-title').textContent()).trim();
  await expect(page.locator('.story-hero .story-meta span').first()).toContainText('Việt Nam');
  await page.locator('#mark-all-read').click();
  await expect(page.locator('.story-hero .story-title')).toHaveText(titleBefore);
});

test('repository metadata (stars/verdict/reason) renders in the reader', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  // Data-independent: exercise the repo-item reader path directly. Live rollups may
  // carry zero GitHub repos in a given period (topRepos empty), so a synthetic repo
  // item verifies stars/verdict/reason survive into the reader regardless of the day.
  const rendered = await page.evaluate(() => {
    const repo = {
      id: 'repo-x', title: 'awesome/repo', desc: 'Một repo đáng chú ý.', detail: '',
      sourceName: 'GitHub', sourceDate: '', topicLabel: 'Trending', tag: '',
      url: 'https://github.com/awesome/repo',
      stars: '12.3K', verdict: 'Đáng thử', reason: 'Lý do repo này nổi bật.'
    };
    const root = document.createElement('div');
    root.innerHTML = readerHtml(repo, 0, 1);
    const txt = sel => (root.querySelector(sel) || {}).textContent || '';
    return {
      stars: txt('[data-reader-stars]'),
      verdict: txt('[data-reader-verdict]'),
      reason: txt('[data-reader-reason]')
    };
  });

  expect(rendered.stars).toContain('12.3K');
  expect(rendered.verdict).toContain('Đáng thử');
  expect(rendered.reason).toContain('nổi bật');
});

test('reader separates feed summary from detail and labels legacy fallback honestly', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const rendered = await page.evaluate(() => {
    const synthetic = {
      id: 'synthetic-detail', title: 'Một tiêu đề kiểm thử', desc: 'Tóm tắt để quét nhanh.',
      detail: 'Chi tiết dài hơn, bổ sung bối cảnh. Phần này không lặp lại nguyên văn tóm tắt.',
      sourceName: 'Nguồn kiểm thử', sourceDate: '', topicLabel: 'Kiểm thử', tag: '', url: 'https://example.com'
    };
    const legacy = { ...synthetic, detail: '' };
    const root = document.createElement('div');
    root.innerHTML = readerHtml(synthetic, 0, 1);
    const detail = root.querySelector('[data-reader-copy]');
    root.innerHTML = readerHtml(legacy, 0, 1);
    return {
      detailText: detail.textContent,
      detailKind: detail.dataset.contentKind,
      fallbackKind: root.querySelector('[data-reader-copy]').dataset.contentKind,
      fallbackDisclosure: root.querySelector('.reader-disclosure').textContent
    };
  });

  expect(rendered.detailText).toContain('bổ sung bối cảnh');
  expect(rendered.detailKind).toBe('detail');
  expect(rendered.fallbackKind).toBe('summary');
  expect(rendered.fallbackDisclosure).toContain('chỉ lưu bản tóm tắt');
});

test('reader navigation stays fixed across desktop, adaptive, and mobile layouts', async ({ page }) => {
  for (const viewport of [
    { width: 1366, height: 768 },
    { width: 1180, height: 768 },
    { width: 390, height: 844 }
  ]) {
    await page.setViewportSize(viewport);
    await waitForDigest(page);
    await page.locator('[data-story-id]').first().click();

    const nav = page.locator('.reader-nav');
    const pane = page.locator('#reader-pane');
    const initialNav = await nav.boundingBox();
    const paneBox = await pane.boundingBox();
    expect(initialNav).toBeTruthy();
    expect(Math.abs(initialNav.y + initialNav.height - (paneBox.y + paneBox.height))).toBeLessThanOrEqual(1);

    await page.locator('[data-reader-step="1"]').click();
    const changedNav = await nav.boundingBox();
    expect(Math.abs(changedNav.y - initialNav.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(changedNav.height - initialNav.height)).toBeLessThanOrEqual(1);

    await page.locator('.reader-scroll').first().evaluate(node => { node.scrollTop = node.scrollHeight; });
    const scrolledNav = await nav.boundingBox();
    expect(Math.abs(scrolledNav.y - initialNav.y)).toBeLessThanOrEqual(1);
  }
});

test('reader keyboard navigation restores focus after replacing story content', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);
  await page.locator('[data-story-id]').first().click();

  await page.keyboard.press('Alt+ArrowDown');
  await expect(page.locator('[data-reader-step="1"]')).toBeFocused();
  await expect.poll(() => page.locator('.reader-scroll').first().evaluate(node => node.scrollTop)).toBe(0);
});

test('dashboard grid adapts without horizontal overflow', async ({ page }) => {
  const cases = [
    { width: 390, expected: 1 },
    { width: 900, expected: 2 },
    { width: 1180, expected: 2 },
    { width: 1366, expected: 3 },
    { width: 1920, expected: 4 },
    { width: 2560, expected: 4 }
  ];

  // Fixed digest: the live card of the day may be too short to have a long tail.
  await useFixtureDigest(page);
  for (const item of cases) {
    await page.setViewportSize({ width: item.width, height: 900 });
    await waitForDigest(page);
    const columns = await page.locator('.compact-grid').first().evaluate(grid => getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length);
    expect(columns).toBe(item.expected);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow).toBeFalsy();
  }
});

test('wide dashboard keeps a balanced lead row and fills supporting sections', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await waitForDigest(page);

  const metrics = await page.evaluate(() => {
    const hero = document.querySelector('.story-hero').getBoundingClientRect();
    const primary = document.querySelector('.primary-stack').getBoundingClientRect();
    const secondary = document.querySelector('.secondary-grid').getBoundingClientRect();
    const secondaryCards = Array.from(document.querySelectorAll('.secondary-grid .story-card'));
    const lastSecondary = secondaryCards.at(-1).getBoundingClientRect();
    const headlinePanel = document.querySelector('.headline-panel').getBoundingClientRect();
    const headlineList = document.querySelector('.headline-list');
    const lastHeadline = headlineList.querySelector('.story-card:last-child').getBoundingClientRect();
    return {
      headlineColumns: getComputedStyle(headlineList).gridTemplateColumns.split(' ').length,
      headlineGap: Math.abs(headlineList.getBoundingClientRect().right - lastHeadline.right),
      leadRatio: hero.width / primary.width,
      secondaryGap: Math.abs(secondary.right - lastSecondary.right),
      headlineFill: headlineList.getBoundingClientRect().width / headlinePanel.width
    };
  });

  expect(metrics.leadRatio).toBeGreaterThan(1.3);
  expect(metrics.leadRatio).toBeLessThan(1.65);
  expect(metrics.secondaryGap).toBeLessThan(2);
  expect(metrics.headlineFill).toBeGreaterThan(0.98);
  expect(metrics.headlineColumns).toBe(2);
  expect(metrics.headlineGap).toBeLessThan(3);
});

test('long-tail rows are full and widened cards keep the photo beside the text', async ({ page }) => {
  await useFixtureDigest(page);
  for (const width of [900, 1366, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await waitForDigest(page);
    const result = await page.evaluate(() => ({
      gaps: Array.from(document.querySelectorAll('.topic-group .compact-grid')).map(grid =>
        Math.abs(grid.getBoundingClientRect().right - grid.lastElementChild.getBoundingClientRect().right)),
      wideThumbShares: Array.from(document.querySelectorAll('.topic-group .story-compact'))
        .filter(card => card.clientWidth >= 600)
        .map(card => card.querySelector('.story-thumb').getBoundingClientRect().width / card.clientWidth)
    }));
    expect(result.gaps.length).toBeGreaterThan(0);
    for (const gap of result.gaps) expect(gap).toBeLessThan(2);
    for (const share of result.wideThumbShares) expect(share).toBeLessThan(0.5);
  }
});

test('reader close button stays visible while a long article scrolls', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await useFixtureDigest(page);
  await waitForDigest(page);
  await page.locator('.story-hero').click();
  await page.locator('.reader-scroll').evaluate(node => { node.scrollTop = node.scrollHeight; });
  await expect(page.locator('[data-close-reader]')).toBeInViewport();
});

test('image-less cards use compact topic markers while real images retain visual space', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await waitForDigest(page);

  // Force the image-less state so the compact-marker layout is asserted deterministically
  // — live data now carries real thumbnails on some cards (has-image), which is exercised
  // separately below by re-adding the class.
  const ratios = await page.locator('.story-primary').evaluateAll(cards => cards.map(card => {
    const visual = card.querySelector('.story-visual');
    visual.classList.remove('has-image', 'img-ready');
    const v = visual.getBoundingClientRect();
    const body = card.querySelector('.story-card-body').getBoundingClientRect();
    return v.width / (v.width + body.width);
  }));

  expect(ratios).toHaveLength(2);
  for (const ratio of ratios) expect(ratio).toBeLessThan(0.06);

  const imageRatio = await page.locator('.story-primary').first().evaluate(card => {
    card.querySelector('.story-visual').classList.add('has-image');
    const v = card.querySelector('.story-visual').getBoundingClientRect();
    const body = card.querySelector('.story-card-body').getBoundingClientRect();
    return v.width / (v.width + body.width);
  });
  expect(imageRatio).toBeGreaterThan(0.36);
  expect(imageRatio).toBeLessThan(0.42);

  const secondaryFallbacks = await page.locator('.story-secondary .story-visual').evaluateAll(visuals => visuals.map(visual => {
    visual.classList.remove('has-image', 'img-ready');
    return {
      height: visual.getBoundingClientRect().height,
      monogramVisible: getComputedStyle(visual.querySelector('.visual-monogram')).display !== 'none'
    };
  }));
  expect(secondaryFallbacks.length).toBeGreaterThan(0);
  for (const fallback of secondaryFallbacks) {
    expect(fallback.height).toBeLessThan(52);
    expect(fallback.monogramVisible).toBe(false);
  }
});

test('featured cards lazy-load a real thumbnail, else fall back to the monogram tile', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const result = await page.evaluate(() => {
    const base = { topicField: 'vietnam', topicLabel: 'Việt Nam', title: 'Tiêu đề kiểm thử' };
    const parse = html => { const d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; };
    const withImg = parse(storyVisualHtml({ ...base, image: 'https://cdn.example/x.jpg' }));
    const noImg = parse(storyVisualHtml({ ...base, image: '' }));
    const img = withImg.querySelector('img.visual-img');
    return {
      hasImageClass: withImg.classList.contains('has-image'),
      imgSrc: img && img.getAttribute('src'),
      imgLoading: img && img.getAttribute('loading'),
      imgDecoding: img && img.getAttribute('decoding'),
      imgHasErrorHandler: img ? img.hasAttribute('onerror') : false,
      monogramPresent: !!withImg.querySelector('.visual-monogram'),
      noImgHasImageClass: noImg.classList.contains('has-image'),
      noImgHasImg: !!noImg.querySelector('img.visual-img')
    };
  });

  expect(result.hasImageClass).toBe(true);
  expect(result.imgSrc).toBe('https://cdn.example/x.jpg');
  expect(result.imgLoading).toBe('lazy');
  expect(result.imgDecoding).toBe('async');
  expect(result.imgHasErrorHandler).toBe(true);
  expect(result.monogramPresent).toBe(true);
  expect(result.noImgHasImageClass).toBe(false);
  expect(result.noImgHasImg).toBe(false);
});

test('home-back button anchors the brand cluster and adapts to viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const back = page.locator('#home-back');
  await expect(back).toBeVisible();
  await expect(back).toHaveAttribute('href', '/');
  await expect(back).toHaveAttribute('aria-label', /trang chủ/i);
  // Must be the leftmost brand element — where users reach for "back".
  const firstId = await page.locator('.brand > *').first().getAttribute('id');
  expect(firstId).toBe('home-back');
  await expect(back.locator('.home-back-label')).toBeVisible();

  // Mobile: collapses to an icon-only control, label hidden, still tappable.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(back).toBeVisible();
  await expect(back.locator('.home-back-label')).toBeHidden();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  expect(overflow).toBeFalsy();
});

test('hero and light surfaces preserve readable contrast after read state', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const hero = page.locator('.story-hero');
  const title = hero.locator('.story-title');
  const titleColorBefore = await title.evaluate(node => getComputedStyle(node).color);
  await hero.click();
  await page.locator('[data-close-reader]').click();
  await expect(hero).toHaveClass(/read/);
  await expect(title).toHaveCSS('color', titleColorBefore);

  const ratios = await page.evaluate(() => {
    const parse = value => {
      const color = value.trim();
      if (color.startsWith('#')) {
        const hex = color.slice(1);
        return [0, 2, 4].map(offset => Number.parseInt(hex.slice(offset, offset + 2), 16));
      }
      return color.match(/[\d.]+/g).slice(0, 3).map(Number);
    };
    const luminance = rgb => {
      const channels = rgb.map(value => {
        const channel = value / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
    };
    const contrast = (a, b) => {
      const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
      return (light + 0.05) / (dark + 0.05);
    };
    const root = getComputedStyle(document.documentElement);
    return {
      muted: contrast(parse(root.getPropertyValue('--muted')), parse(root.getPropertyValue('--surface'))),
      faint: contrast(parse(root.getPropertyValue('--faint')), parse(root.getPropertyValue('--bg')))
    };
  });

  expect(ratios.muted).toBeGreaterThanOrEqual(4.5);
  expect(ratios.faint).toBeGreaterThanOrEqual(4.5);
});

test('read cards lose elevation without sacrificing text contrast in either theme', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  for (const theme of ['light', 'dark']) {
    await page.evaluate(nextTheme => { document.body.dataset.theme = nextTheme; }, theme);
    const state = await page.locator('.story-secondary').first().evaluate(card => {
      card.style.transition = 'none';
      const snapshot = () => {
        const cardStyle = getComputedStyle(card);
        const actionStyle = getComputedStyle(card.querySelector('.story-action'));
        return { background: cardStyle.backgroundColor, shadow: cardStyle.boxShadow, action: actionStyle.color };
      };
      card.classList.remove('read');
      const unread = snapshot();
      card.classList.add('read');
      const read = snapshot();
      return { unread, read };
    });

    expect(state.read.background).not.toBe(state.unread.background);
    expect(state.read.shadow).not.toBe(state.unread.shadow);
    expect(state.read.action).not.toBe(state.unread.action);
  }
});

test('responsive boundaries preserve desktop, adaptive, and mobile contracts', async ({ page }) => {
  const cases = [
    { width: 1181, columns: 2, navVisible: false, readerInViewport: false },
    { width: 1180, columns: 1, navVisible: true, readerInViewport: false },
    { width: 901, columns: 1, navVisible: true, readerInViewport: false },
    { width: 900, columns: 1, navVisible: true, readerInViewport: false }
  ];

  for (const item of cases) {
    await page.setViewportSize({ width: item.width, height: 768 });
    await waitForDigest(page);
    await expect(page.locator('#nav-toggle'))[item.navVisible ? 'toBeVisible' : 'toBeHidden']();
    const readerInViewport = await page.locator('#reader-pane').evaluate(reader => {
      const rect = reader.getBoundingClientRect();
      return rect.right > 0 && rect.left < window.innerWidth && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    expect(readerInViewport).toBe(item.readerInViewport);
    const columns = await page.locator('.app-shell').evaluate(shell => {
      const style = getComputedStyle(shell);
      return style.display === 'grid' ? style.gridTemplateColumns.split(' ').filter(Boolean).length : 1;
    });
    expect(columns).toBe(item.columns);
  }
});

test('search filters the live feed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const firstTitle = (await page.locator('.story-title').first().textContent()).trim();
  const query = firstTitle.split(/\s+/).find(word => word.length >= 5) || firstTitle;
  await page.locator('#search-input').fill(query);

  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  const titles = await page.locator('.story-title').allTextContents();
  expect(titles.length).toBeGreaterThan(0);
  expect(titles.some(title => title.toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')))).toBeTruthy();
});

test('search matches Vietnamese text without diacritics', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  const fold = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D');
  const titlesBeforeSearch = await page.locator('.story-title').allTextContents();
  const accentedWord = titlesBeforeSearch
    .flatMap(title => title.split(/\s+/))
    .find(word => word.length >= 3 && fold(word) !== word);
  expect(accentedWord).toBeTruthy();
  const query = fold(accentedWord);
  await page.locator('#search-input').fill(query);

  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  const titles = await page.locator('.story-title').allTextContents();
  expect(titles.some(item => fold(item).toLocaleLowerCase('vi').includes(query.toLocaleLowerCase('vi')))).toBeTruthy();
});

test('loading, empty search, and completed read states are actionable and announced', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/latest.json*', async route => {
    await new Promise(resolve => setTimeout(resolve, 500));
    await route.continue();
  });

  const navigation = page.goto('/');
  await expect(page.locator('#feed-list')).toHaveAttribute('aria-busy', 'true');
  await expect(page.locator('.loading-dashboard')).toBeVisible();
  await navigation;
  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  await expect(page.locator('#feed-list')).toHaveAttribute('aria-busy', 'false');

  await page.locator('#search-input').fill('khong-co-ket-qua-chac-chan');
  await expect(page.locator('.state-filter')).toBeVisible();
  await expect(page.locator('[data-reset-feed]')).toBeVisible();
  await page.locator('[data-reset-feed]').click();
  await expect(page.locator('#search-input')).toHaveValue('');
  await expect(page.locator('#search-input')).toBeFocused();
  await expect(page.locator('.story-hero')).toBeVisible();

  const markAll = page.locator('#mark-all-read');
  await markAll.click();
  await expect(markAll).toBeDisabled();
  await expect(markAll).toHaveText('Đã đọc tất cả');
});

test('critical data failure renders a clear retry state instead of an empty dashboard', async ({ page }) => {
  for (const file of ['latest.json', 'cards.json']) {
    await page.route(`**/${file}*`, route => route.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  }
  await page.goto('/');

  await expect(page.locator('#feed-list')).toHaveAttribute('aria-busy', 'false');
  await expect(page.locator('.state-error')).toBeVisible();
  await expect(page.locator('[data-retry-load]')).toHaveText('Thử tải lại');
  await expect(page.locator('#feed-title')).toHaveText('Bản tin tạm gián đoạn');
  await expect(page.locator('[data-story-id]')).toHaveCount(0);
});

test('digest is cached locally and survives an offline reload (stale-while-revalidate)', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  // First load must have written the digest to localStorage for instant repeat paints.
  const cached = await page.evaluate(() => localStorage.getItem('caman:data:latest.json'));
  expect(cached).toBeTruthy();
  expect(JSON.parse(cached).length).toBeGreaterThan(0);
  // The 30-day archive is deliberately NOT mirrored into localStorage (~800 KB).
  expect(await page.evaluate(() => localStorage.getItem('caman:data:cards.json'))).toBeNull();

  // Fetches must NOT carry the old ?v= cache-buster (which defeated HTTP caching).
  const urls = [];
  page.on('request', req => { if (/(latest|cards)\.json/.test(req.url())) urls.push(req.url()); });

  // Kill the network for the data files and reload — the cached copy should still render.
  await page.route('**/latest.json*', route => route.abort());
  await page.route('**/cards.json*', route => route.abort());
  await page.reload();
  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  expect(urls.every(u => !/[?&]v=\d/.test(u))).toBeTruthy();
});

test('today paints from latest.json without waiting for the 30-day archive', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  let releaseArchive;
  const archiveGate = new Promise(resolve => { releaseArchive = resolve; });
  await page.route('**/cards.json*', async route => {
    await archiveGate;
    await route.continue();
  });

  await page.goto('/');
  // The digest is on screen while cards.json is still held back.
  await expect(page.locator('.story-hero')).toBeVisible();
  const weekLinks = page.locator('#archive-nav a[href^="#weekgroup-"]');
  const weeksBefore = await weekLinks.count();
  const firstStory = await page.locator('[data-story-id]').first().getAttribute('data-story-id');
  await page.locator('#feed-list').evaluate(el => { el.scrollTop = 200; });

  // Once the archive lands, older weeks join the nav — the feed itself is untouched.
  releaseArchive();
  await expect.poll(() => weekLinks.count()).toBeGreaterThan(weeksBefore);
  await expect(page.locator('[data-story-id]').first()).toHaveAttribute('data-story-id', firstStory);
  expect(await page.locator('#feed-list').evaluate(el => el.scrollTop)).toBeGreaterThan(0);
});

test('falls back to the full archive when latest.json is missing', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.route('**/latest.json*', route => route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' }));
  await page.goto('/');
  await expect(page.locator('.story-hero')).toBeVisible();
  await expect(page.locator('#feed-list')).toHaveAttribute('aria-busy', 'false');
});

test('a fresh load snaps to the latest digest even when the URL carries a stale day-hash', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/');
  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  const latest = await page.evaluate(() => location.hash);
  expect(latest).toMatch(/^#card-/);

  // Grab an OLDER day link from the archive (a valid, non-latest #card- hash).
  const stale = await page.locator('a[href^="#card-"]').evaluateAll(
    (links, latest) => links.map(a => a.getAttribute('href')).find(h => h && h !== latest),
    latest
  );
  test.skip(!stale, 'archive has only one day — no stale hash to exercise');

  // Simulate reopening a bookmark/history entry that kept yesterday in the URL: put the
  // stale hash on the URL, then do a real full reload so init() runs fresh (a plain
  // same-document hash change would not re-run init).
  await page.evaluate(h => { location.hash = h; }, stale);
  await page.reload();
  await expect(page.locator('[data-story-id]').first()).toBeVisible();
  // It must snap back to the latest digest, not honor the stale day.
  expect(await page.evaluate(() => location.hash)).toBe(latest);

  // But in-app navigation to that older day must still work (not force-reset).
  await page.locator(`a[href="${stale}"]`).first().click();
  expect(await page.evaluate(() => location.hash)).toBe(stale);
});

test('current archive and topic selections expose semantic state', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await waitForDigest(page);

  await expect(page.locator('.archive-link.active')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('.topic-chip.active')).toHaveAttribute('aria-pressed', 'true');
  const nextTopic = page.locator('.topic-chip').nth(1);
  await nextTopic.click();
  await expect(nextTopic).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.topic-chip').first()).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('.topic-nav-link.active')).toHaveAttribute('aria-pressed', 'true');
});

// ── Carried over from the Premium visual pass ──────────────────────────────────────
// A fixed two-day digest: a full day (enough stories to reach the long tail, in two
// topic runs) and an older day with no stories at all.
function fixtureDigest() {
  const story = (topic, n, withImage) => ({
    title: `Tin ${topic} số ${n}`,
    desc: `Tóm tắt ${topic} ${n}.`,
    url: `https://example.com/${topic}/${n}`,
    source: '10/11 · Báo Mẫu',
    ...(withImage ? { image: `https://example.com/img/${topic}-${n}.jpg` } : {})
  });
  const many = (topic, count) => Array.from({ length: count }, (_, i) => story(topic, i + 1, true));
  return [
    { date: '2026-11-10', dayLabel: 'Thứ Ba', dateLabel: '10/11/2026', tech: many('tech', 8), gaming: many('gaming', 6), entertainment: many('entertainment', 6) },
    { date: '2026-11-09', dayLabel: 'Thứ Hai', dateLabel: '09/11/2026', tech: [], gaming: [] }
  ];
}

async function useFixtureDigest(page) {
  const body = JSON.stringify(fixtureDigest());
  for (const file of ['latest.json', 'cards.json']) {
    await page.route(`**/${file}*`, route => route.fulfill({ contentType: 'application/json', body }));
  }
  // No real publisher images in the fixture: answer every image request with a 1x1 GIF.
  const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  await page.route('https://example.com/img/**', route => route.fulfill({ contentType: 'image/gif', body: gif }));
}

test('an empty past day explains itself and links to the nearest day with stories', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await useFixtureDigest(page);
  await page.goto('/');
  await expect(page.locator('.story-hero')).toBeVisible();

  // The empty day stays out of the rail until it is the one being viewed.
  await expect(page.locator('#archive-nav a[href="#card-2026-11-09"]')).toHaveCount(0);
  await page.evaluate(() => { location.hash = '#card-2026-11-09'; });

  await expect(page.locator('.state-past')).toBeVisible();
  await expect(page.locator('.state-past strong')).toHaveText('Ngày này không có bản tin');
  await expect(page.locator('#topic-strip')).toBeEmpty();
  await expect(page.locator('#mark-all-read')).toBeHidden();
  await expect(page.locator('#archive-nav a[href="#card-2026-11-09"]')).toContainText('Trống');

  await page.locator('.state-past a.state-action').click();
  await expect(page.locator('.story-hero')).toBeVisible();
  expect(await page.evaluate(() => location.hash)).toBe('#card-2026-11-10');
});

test('long tail is labelled by topic run and its thumbnails load only near the viewport', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await useFixtureDigest(page);
  await page.goto('/');
  await expect(page.locator('.story-hero')).toBeVisible();

  // The hero photo is the LCP element: fetched eagerly, at high priority.
  await expect(page.locator('.story-hero .visual-img')).toHaveAttribute('loading', 'eager');
  await expect(page.locator('.story-hero .visual-img')).toHaveAttribute('fetchpriority', 'high');

  // Story order is untouched; consecutive stories of one topic share a labelled group.
  const groups = page.locator('.more-stories .topic-group');
  expect(await groups.count()).toBeGreaterThan(1);
  await expect(groups.first().locator('.topic-group-head')).toBeVisible();
  const cardsInGroups = await page.locator('.more-stories .topic-group .story-compact').count();
  expect(cardsInGroups).toBe(await page.locator('.story-compact').count());

  // Far-down thumbnails still hold their URL in data-src …
  const lastThumb = page.locator('.story-compact .story-thumb img').last();
  await expect(lastThumb).toHaveAttribute('data-src', /example\.com\/img/);
  // … and get a real src once scrolled into view.
  await lastThumb.scrollIntoViewIfNeeded();
  await expect(lastThumb).toHaveAttribute('src', /example\.com\/img/);
  await expect(lastThumb).not.toHaveAttribute('data-src', /.*/);
});

test('reader sheet shows the story photo', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await useFixtureDigest(page);
  await page.goto('/');
  await page.locator('.story-hero').click();
  await expect(page.locator('#reader-pane')).toHaveClass(/open/);
  await expect(page.locator('#reader-pane .reader-figure img')).toBeVisible();
});
