return (async () => {
    try {
        const origin = 'https://www.dndbeyond.com';
        const chapter = location.pathname.split('/').filter(Boolean).at(-1);
        if (location.origin !== origin || !['crafting','harvesting'].includes(chapter) ||
            location.pathname.replace(/\/$/,'') !== new URL(chapter, helianaBook).pathname)
            throw Error('Open one of the two Heliana chapters in D&D Beyond first.');
        const other = chapter === 'crafting' ? 'harvesting' : 'crafting';
        const response = await fetch(new URL(other, helianaBook), {
            credentials:'same-origin', signal:AbortSignal.timeout(14000)
        });
        if (!response.ok || new URL(response.url).origin !== origin ||
            new URL(response.url).pathname.replace(/\/$/,'') !== new URL(other, helianaBook).pathname)
            throw Error('D&D Beyond did not provide both chapters. Check your sign-in and access to Heliana Part 1.');
        const companion = new DOMParser().parseFromString(await response.text(),'text/html');
        return {catalog: chapter === 'crafting' ? helianaParseCatalog(document,companion) : helianaParseCatalog(companion,document)};
    } catch (error) {
        return {error:error.message || 'Could not read the book tables.'};
    }
})();
