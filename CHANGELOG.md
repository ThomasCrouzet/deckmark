# Changelog

All notable changes to **DeckMark** are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [4.5.0](https://github.com/ThomasCrouzet/deckmark/compare/v4.4.0...v4.5.0) (2027-01-02)


### Features

* **agents:** show the text of an agent change before and after you accept it ([#1031](https://github.com/ThomasCrouzet/deckmark/issues/1031)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **capture:** record the quick capture shortcut with the keyboard ([#1058](https://github.com/ThomasCrouzet/deckmark/issues/1058)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** show the match count in Source search and align it with Edit search ([#1055](https://github.com/ThomasCrouzet/deckmark/issues/1055)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **read:** explain why an image is not shown ([#1054](https://github.com/ThomasCrouzet/deckmark/issues/1054)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **read:** render footnotes and GitHub alerts ([#1052](https://github.com/ThomasCrouzet/deckmark/issues/1052)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **read:** show broken wiki links ([#1053](https://github.com/ThomasCrouzet/deckmark/issues/1053)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))


### Bug Fixes

* **a11y:** give each status bar button a 24 px target ([#1045](https://github.com/ThomasCrouzet/deckmark/issues/1045)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **a11y:** name row buttons and use one name for each editor mode ([#1044](https://github.com/ThomasCrouzet/deckmark/issues/1044)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **agent:** give the Stop control a readable color in the light theme ([#976](https://github.com/ThomasCrouzet/deckmark/issues/976)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **agent:** keep the agent bridge out of the audience and capture windows ([#976](https://github.com/ThomasCrouzet/deckmark/issues/976)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **agents:** refuse a folder or a scope that agents cannot use ([#1030](https://github.com/ThomasCrouzet/deckmark/issues/1030)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **desktop:** save a file of a disk folder to its original place ([#1035](https://github.com/ThomasCrouzet/deckmark/issues/1035)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **desktop:** translate the native macOS menu items and declare the app languages ([#1039](https://github.com/ThomasCrouzet/deckmark/issues/1039)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **disk:** mark a file as changed only after an edit ([#1037](https://github.com/ThomasCrouzet/deckmark/issues/1037)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **disk:** open one document for one file and show paths for equal names ([#1056](https://github.com/ThomasCrouzet/deckmark/issues/1056)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep blank lines typed slowly in a note ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep reserved characters of a note beside links ([#1034](https://github.com/ThomasCrouzet/deckmark/issues/1034)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep text that one input event inserts before inline Markdown ([#1032](https://github.com/ThomasCrouzet/deckmark/issues/1032)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep the caret that moves during a heading update ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep the redo key from running undo in a code file ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep the redo key from running undo in Source mode ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep the redo keys from running undo ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** keep undone text out of the saved note ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** save a typed alert marker without an escape ([#1052](https://github.com/ThomasCrouzet/deckmark/issues/1052)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **editor:** save a typed link or URL without escapes ([#1034](https://github.com/ThomasCrouzet/deckmark/issues/1034)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **export:** continue without the images that fail ([#1040](https://github.com/ThomasCrouzet/deckmark/issues/1040)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **export:** keep table words whole in HTML and PDF ([#1050](https://github.com/ThomasCrouzet/deckmark/issues/1050)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **graph:** draw no link through an unrelated node of a small graph ([#1051](https://github.com/ThomasCrouzet/deckmark/issues/1051)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **graph:** show readable labels in a narrow panel ([#1051](https://github.com/ThomasCrouzet/deckmark/issues/1051)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **i18n:** give DeckMark Desktop its own texts without developer details ([#1048](https://github.com/ThomasCrouzet/deckmark/issues/1048)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **i18n:** remove storage and budget jargon from the settings ([#1048](https://github.com/ThomasCrouzet/deckmark/issues/1048)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **i18n:** translate block buttons, keys and profiles and use plural forms ([#1049](https://github.com/ThomasCrouzet/deckmark/issues/1049)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **layout:** keep the top bar on one row with no cut text ([#1046](https://github.com/ThomasCrouzet/deckmark/issues/1046)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **links:** do not report a footnote definition as a broken link ([#1041](https://github.com/ThomasCrouzet/deckmark/issues/1041)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **presentation:** keep the web view in its window after a full-screen exit ([#1028](https://github.com/ThomasCrouzet/deckmark/issues/1028)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **projects:** keep Close in the header corner and show the edition limits ([#1047](https://github.com/ThomasCrouzet/deckmark/issues/1047)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **projects:** return the focus when the Git panel closes ([#1043](https://github.com/ThomasCrouzet/deckmark/issues/1043)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **projects:** show a neutral message after Cancel in a disk conflict ([#1042](https://github.com/ThomasCrouzet/deckmark/issues/1042)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **projects:** write the files whose links a rename changed ([#1036](https://github.com/ThomasCrouzet/deckmark/issues/1036)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **read:** keep the remote images notice clear of the Annotate button ([#1054](https://github.com/ThomasCrouzet/deckmark/issues/1054)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **read:** keep the words of table cells whole ([#1050](https://github.com/ThomasCrouzet/deckmark/issues/1050)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **shortcuts:** keep the section sign and the German colon off the Source chord ([#1033](https://github.com/ThomasCrouzet/deckmark/issues/1033)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **shortcuts:** open Source mode with the chord that types / ([#1033](https://github.com/ThomasCrouzet/deckmark/issues/1033)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **source:** show the first search match while the user types ([#1055](https://github.com/ThomasCrouzet/deckmark/issues/1055)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **ui:** shorten the Actions menu and use one name for each command ([#1057](https://github.com/ThomasCrouzet/deckmark/issues/1057)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))
* **ui:** show one save state for the file on disk on each surface ([#1038](https://github.com/ThomasCrouzet/deckmark/issues/1038)) ([5581e74](https://github.com/ThomasCrouzet/deckmark/commit/5581e7495aadada71cc37d9cb99714c9532add3b))


## [4.4.0](https://github.com/ThomasCrouzet/deckmark/compare/v4.3.0...v4.4.0) (2027-01-01)


### Features

* **agent:** add the action registry, the dispatcher and the shortcut projection ([#975](https://github.com/ThomasCrouzet/deckmark/issues/975)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** add the Agents panel, the one-step connection and the published skill ([#975](https://github.com/ThomasCrouzet/deckmark/issues/975), [#994](https://github.com/ThomasCrouzet/deckmark/issues/994)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** enforce consent, levels and sessions in the MCP layer ([#975](https://github.com/ThomasCrouzet/deckmark/issues/975), [#994](https://github.com/ThomasCrouzet/deckmark/issues/994)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** link the MCP server to the running app over a local socket ([#976](https://github.com/ThomasCrouzet/deckmark/issues/976)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** route the app surfaces through the registry dispatcher ([#975](https://github.com/ThomasCrouzet/deckmark/issues/975)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** serve the MCP contract from the app binary ([#975](https://github.com/ThomasCrouzet/deckmark/issues/975)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **agent:** verify the installed skill copy and fail closed on a silent update ([#994](https://github.com/ThomasCrouzet/deckmark/issues/994)) ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **benchmark:** verify the interaction corpus features and record the host load ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([4369d70](https://github.com/ThomasCrouzet/deckmark/commit/4369d70c0b975cd0864c75577e37d7cce8c7ddfc))


### Bug Fixes

* **ci:** keep the application log in the native benchmark failure artifact ([65fba13](https://github.com/ThomasCrouzet/deckmark/commit/65fba131621e7518766e444b0c24b02e00322ccf))
* **ci:** render the packaging check without CLI archives ([bbb4576](https://github.com/ThomasCrouzet/deckmark/commit/bbb45763f24439d33ab65c3dd024e2abea9d8631))
* **deps:** update zbus to 5.19.3 (RUSTSEC-2026-0752) ([65fba13](https://github.com/ThomasCrouzet/deckmark/commit/65fba131621e7518766e444b0c24b02e00322ccf))
* **editor:** count table cells without a leading pipe in the source scan ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([04bfd6b](https://github.com/ThomasCrouzet/deckmark/commit/04bfd6b68acf575dd31945d4cbef7f7782eda4a1))
* **editor:** keep the source view at the top after a Read visit ([#1020](https://github.com/ThomasCrouzet/deckmark/issues/1020)) ([0fdf045](https://github.com/ThomasCrouzet/deckmark/commit/0fdf045bc4bd676c2473d5fa48a5e0f53e65863f))
* **editor:** open notes with their Mermaid previews, and keep new diagrams editable ([#1017](https://github.com/ThomasCrouzet/deckmark/issues/1017)) ([f362380](https://github.com/ThomasCrouzet/deckmark/commit/f362380e3c5a01df0db59b6b914b97b0c79cb735))
* **editor:** stop the ProseMirror observer during the containment sample ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([04bfd6b](https://github.com/ThomasCrouzet/deckmark/commit/04bfd6b68acf575dd31945d4cbef7f7782eda4a1))
* **sidebar:** keep the documents reachable below many tags ([2269bc3](https://github.com/ThomasCrouzet/deckmark/commit/2269bc3c40b11cb7ace47d8d713d1508ef287241))


### Performance Improvements

* **editor:** contain a long note before the editor connects ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([04bfd6b](https://github.com/ThomasCrouzet/deckmark/commit/04bfd6b68acf575dd31945d4cbef7f7782eda4a1))

## [4.3.0](https://github.com/ThomasCrouzet/deckmark/compare/v4.2.0...v4.3.0) (2026-12-30)


### Features

* **settings:** add a local-only performance dashboard ([#945](https://github.com/ThomasCrouzet/deckmark/issues/945)) ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))


### Bug Fixes

* **desktop:** grant the window close permission for the Linux menu item ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))
* **desktop:** keep auxiliary windows out of full-screen tab groups on macOS ([#1005](https://github.com/ThomasCrouzet/deckmark/issues/1005)) ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))
* **editor:** keep the source viewport at the document head after a mode switch ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))
* **security:** skip the glib annotation when the dev-dependency is absent ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))
* **security:** update zbus and use dbus-secret-service for the Linux vault ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))


### Performance Improvements

* **ci:** split the benchmark groups and speed up the desktop jobs ([#1004](https://github.com/ThomasCrouzet/deckmark/issues/1004)) ([66187d0](https://github.com/ThomasCrouzet/deckmark/commit/66187d0bb3c0cbb1c26435e315b57acb8c320ea1))

## [4.2.0](https://github.com/ThomasCrouzet/deckmark/compare/v4.1.0...v4.2.0) (2026-12-24)


### Features

* **backup:** include named versions in a backup ([#949](https://github.com/ThomasCrouzet/deckmark/issues/949)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **backup:** verify named versions with the integrity data ([#949](https://github.com/ThomasCrouzet/deckmark/issues/949)) ([#992](https://github.com/ThomasCrouzet/deckmark/issues/992)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **backup:** write SHA-256 integrity data and verify it without storage ([#992](https://github.com/ThomasCrouzet/deckmark/issues/992)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **cli:** add the backup verify command ([#992](https://github.com/ThomasCrouzet/deckmark/issues/992)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **cli:** validate the portable formats of a file or a project ([#995](https://github.com/ThomasCrouzet/deckmark/issues/995)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **desktop:** add a native audience window ([#997](https://github.com/ThomasCrouzet/deckmark/issues/997)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **export:** add optional presenter notes to HTML export ([#953](https://github.com/ThomasCrouzet/deckmark/issues/953)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **gallery:** add four starter projects and their capture script ([#998](https://github.com/ThomasCrouzet/deckmark/issues/998)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **history:** name and compare versions in the history dialog ([#949](https://github.com/ThomasCrouzet/deckmark/issues/949)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **history:** store named versions and keep them during pruning ([#949](https://github.com/ThomasCrouzet/deckmark/issues/949)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* import Marp, reveal.js and Slidev decks as presentations ([#947](https://github.com/ThomasCrouzet/deckmark/issues/947)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **links:** open a standalone deck from a wiki link ([#951](https://github.com/ThomasCrouzet/deckmark/issues/951)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **onboarding:** add the welcome samples on a first run ([#951](https://github.com/ThomasCrouzet/deckmark/issues/951)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **pwa:** receive shared Markdown files through the service worker ([#950](https://github.com/ThomasCrouzet/deckmark/issues/950)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **search:** index slide text in the local index ([#996](https://github.com/ThomasCrouzet/deckmark/issues/996)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **search:** weight the token bonus by word rarity ([#996](https://github.com/ThomasCrouzet/deckmark/issues/996)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **settings:** show backup age, restore checks and a verification report ([#992](https://github.com/ThomasCrouzet/deckmark/issues/992)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **site:** publish the roadmap and gallery pages in the Web build ([#954](https://github.com/ThomasCrouzet/deckmark/issues/954)) ([#998](https://github.com/ThomasCrouzet/deckmark/issues/998)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **slides:** add a presentation timer to Present mode ([#956](https://github.com/ThomasCrouzet/deckmark/issues/956)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **slides:** add a presenter console and an audience window ([#997](https://github.com/ThomasCrouzet/deckmark/issues/997)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **slides:** add the presentation duration to the published schema ([#956](https://github.com/ThomasCrouzet/deckmark/issues/956)) ([#995](https://github.com/ThomasCrouzet/deckmark/issues/995)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **slides:** store an optional presentation duration in the metadata ([#956](https://github.com/ThomasCrouzet/deckmark/issues/956)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))


### Bug Fixes

* **backup:** convert the export text in parts so the page stays usable ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **code:** disable the line ending button until the editor is ready ([#978](https://github.com/ThomasCrouzet/deckmark/issues/978)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **code:** keep the invisibles option set before the editor loads ([#978](https://github.com/ThomasCrouzet/deckmark/issues/978)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **editor:** keep the first heading in place on the first press ([#951](https://github.com/ThomasCrouzet/deckmark/issues/951)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **export:** return document types and names from a library ZIP ([#946](https://github.com/ThomasCrouzet/deckmark/issues/946)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **format:** keep a trailing lone carriage return in element text ([#995](https://github.com/ThomasCrouzet/deckmark/issues/995)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **import:** keep names and links that an import does not move ([#946](https://github.com/ThomasCrouzet/deckmark/issues/946)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **library:** keep the focused control clear of the panel edge ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **presentations:** keep a quoted end marker inside its element ([#995](https://github.com/ThomasCrouzet/deckmark/issues/995)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **presentations:** report a missing end marker and a later version ([#995](https://github.com/ThomasCrouzet/deckmark/issues/995)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **projects:** give a late editor the caret after a document opens ([#981](https://github.com/ThomasCrouzet/deckmark/issues/981)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **projects:** keep types, folders and code text in a project ZIP ([#946](https://github.com/ThomasCrouzet/deckmark/issues/946)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **pwa:** activate an update while the offline extras load ([#968](https://github.com/ThomasCrouzet/deckmark/issues/968)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **pwa:** keep background downloads out of an update activation ([#968](https://github.com/ThomasCrouzet/deckmark/issues/968)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **search:** fold accents in the local index token bonus ([#996](https://github.com/ThomasCrouzet/deckmark/issues/996)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))


### Performance Improvements

* **bench:** add a versioned interaction benchmark ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **bench:** add budgets for the user interactions ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **editor:** defer the source restore parse at mount ([#993](https://github.com/ThomasCrouzet/deckmark/issues/993)) ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **editor:** sanitize each table and list icon once ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **graph:** remove the quadratic work from the link graph ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **pwa:** announce the startup modules and page styles ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))
* **storage:** read only the closed bodies that memory keeps ([f39b09a](https://github.com/ThomasCrouzet/deckmark/commit/f39b09a7127062fae28908a7772c0b5fdc2232c3))

## [4.1.0](https://github.com/ThomasCrouzet/deckmark/compare/v4.0.2...v4.1.0) (2026-12-20)


### Features

* **images:** resize and recompress images at import ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **import:** import a web folder as a project ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))


### Bug Fixes

* **ai:** translate the provider setup errors ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **backup:** count images and templates in the backup capacity warning ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **backup:** count standalone binary drafts in the backup capacity warning ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **backup:** name the damaged rows when a restore refuses a backup ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **backup:** name the first invalid item in the user language ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** accept the common options for render and apply its timeout ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** bound every synchronous render stage with the timeout ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** give the remote image placeholder in French with --lang fr ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** keep a full search list when the timeout expires ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** keep remote images inert in rendered HTML ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** keep the mode of an output file that an export replaces ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** leave the output archive out of a project ZIP export ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** order project paths by code point ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **clipboard:** resolve project images when a note is copied as rich HTML ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** refuse remote images in the rendered HTML policy ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** report search truncation only when a match was left out ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** report search truncation when the last file fills the limit ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** show a placeholder for a remote image ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** stop a long render when the timeout expires ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **cli:** warn when the front matter of a rendered note does not parse ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **code:** label a CR-only file as CR and convert it to LF ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **code:** undo and redo a line ending conversion ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **collection:** name the board column of notes without a value in each locale ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **comments:** confirm a comment delete and report failed comment writes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** check project limits from metadata when a file is written ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** give project limit errors a typed code ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** install project files and backups without hard links ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** keep the hard link error when the fallback fails ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** name the invalid file when another entry blocks a write ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** refuse a rename in a project that a refresh refuses ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** refuse a write in a project that a refresh refuses ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** report the project entry limit as too many files ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **desktop:** skip project entries whose name is not UTF-8 ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **disk:** check the disk links of closed documents too ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **docs-site:** report an inline SVG image that the export removes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **docs-site:** say why an inline SVG image outside the project fails ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **documents:** show the PDF fallback when no inline viewer exists ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **editor:** ignore a source fidelity hint that does not match the text ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **editor:** keep the whole image source when the alternative text is restored ([#966](https://github.com/ThomasCrouzet/deckmark/issues/966)) ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **editor:** paint the line-number gutter with the page color ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **export:** avoid Windows device names and trailing dots in export names ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **export:** export the captured selection in the selection ZIP ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **export:** stamp library and selection ZIP names with the local date ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **files:** fail loudly in development on a write to a deferred body ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **files:** keep the Markdown extension for a dotted note name ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **files:** read the bodies of closed deferred tabs one at a time ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **files:** rename a closed document ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **i18n:** show the status bar and the returning welcome text on the first paint ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **image:** keep image pixels when the annotation eraser runs ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **image:** redraw only the new segments during a pen move ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** accept a remote source above 2 MB in Read mode ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** allow only known AVIF auxiliary types and track fields ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** check the Read mode budget before a decode ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** clear the creation and modification times of AVIF sequence headers ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** drop the bytes after the end of a kept JPEG ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** free the uuid boxes in the AVIF item boxes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** keep a static AVIF when the re-encode is not smaller ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** keep no metadata on any import path ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** keep only allowed segments in a kept JPEG ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** keep only the ICC profile of the JPEG application blocks ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** read the alpha channel in bands of rows ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse a fragmented AVIF sequence ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF data reference box that does not parse ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF Exif item in the track samples ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF Exif item shorter than an empty block ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF item extent outside the data boxes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF metadata item without a location ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** refuse an AVIF pixi box of an unknown version ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** remove AVIF sequence metadata in place ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** remove the JFXX and JFIF thumbnails of a kept JPEG ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** remove the metadata of a remote image at export ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** stop the worker job of a cancelled import ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** test the Read mode budget without a decode ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** try the encoder probe again after a failure ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** use the shown settings when storage is blocked ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **images:** walk the AVIF box tree with an allow list ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **import:** drop a folder selection that the Projects panel did not load ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **import:** refuse single files in the folder import ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **import:** report an unsafe file name and import the rest of the folder ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **keyboard:** require Shift for a punctuation chord that has Shift ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **mcp:** resolve folder-qualified wiki links in the check tool ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **metadata:** read a flow tag list that continues on the next line ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **navigation:** close the find and outline bar with Escape from the document ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **navigation:** keep the find bar open when Escape closes the slash menu ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **presentation:** give new text a color that contrasts with its slide ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **presentation:** keep object shapes when the aspect ratio changes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **presentation:** keep thumbnail and header keys away from the selected object ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **presentation:** start a new text box empty with an editor hint ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **presentation:** state that the body order of slides wins in the format document ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** explain a refused drag out of a disk-linked project ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** explain a refused move out of a disk-linked project ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** keep the move journal when the undo of a failed move fails ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** log a rename recovery that waits for the next start ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** move files on disk for a folder move in a disk-linked project ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** pair moved files from the journal in crash recovery ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** recover a folder move after a crash ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** repair inbound links in rename crash recovery ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **projects:** repair the links inside a note that a crash left moved ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **pwa:** bind the update notice to the newest waiting worker ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **pwa:** report a failed first install and let Retry start again ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **pwa:** report a failed update activation as an update failure ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** bound the alt text scan of the data image reader ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** harden a link that starts with a control character ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** harden an SVG link that has only xlink:href ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** open protocol-relative and other scheme links in a new tab ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** remove remote SVG references from gradients, patterns and text paths ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **render:** render a large data URI image in Read mode on WebKit ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **search:** highlight the match after characters with a longer lower case ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **search:** rebuild a semantic index row after a rename ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **search:** send the full corpus after a search worker restart ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **search:** wait for a closed note to open before the search hit jump ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **sidebar:** move a filtered row against its visible neighbour ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **sidebar:** name the sidebar buttons without empty shortcut text ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **statusbar:** keep the backup reminder icon inside its button ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **storage:** record the closed state of a deferred tab ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **tables:** draw column dividers between cells and keep the row highlight continuous ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **tables:** keep the add row and add column lines thin ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **toc:** keep the outline rows when an edit does not change them ([#967](https://github.com/ThomasCrouzet/deckmark/issues/967)) ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **toolbar:** name the toolbar and phone bar buttons without empty shortcut text ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **ui:** keep the sidebar preference out of layout changes ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))
* **workspaces:** show the footer count only after the list loads ([374e0af](https://github.com/ThomasCrouzet/deckmark/commit/374e0af8ee375ff35347ce335b3fa7c88caa7486))

## [4.0.2](https://github.com/ThomasCrouzet/deckmark/compare/v4.0.1...v4.0.2) (2026-12-20)


### Bug Fixes

* **ui:** fit the clipped shell in small and zoomed windows ([dcab5c2](https://github.com/ThomasCrouzet/deckmark/commit/dcab5c28d66d34f3dfec4c28ac35cb458c2ee6f7))
* **ui:** keep the app shell at the window origin ([dcab5c2](https://github.com/ThomasCrouzet/deckmark/commit/dcab5c28d66d34f3dfec4c28ac35cb458c2ee6f7))

## [4.0.1](https://github.com/ThomasCrouzet/deckmark/compare/v4.0.0...v4.0.1) (2026-12-20)


### Bug Fixes

* **editor:** let the Source shortcut win inside a code block ([0514930](https://github.com/ThomasCrouzet/deckmark/commit/0514930bbed2c64931e0cd87196438d57e63caf3))
* **editor:** make existing code blocks editable when Edit mode opens ([0514930](https://github.com/ThomasCrouzet/deckmark/commit/0514930bbed2c64931e0cd87196438d57e63caf3))
* **status:** keep the offline state visible in the status bar ([0514930](https://github.com/ThomasCrouzet/deckmark/commit/0514930bbed2c64931e0cd87196438d57e63caf3))

## [4.0.0](https://github.com/ThomasCrouzet/deckmark/compare/v3.1.0...v4.0.0) (2026-12-20)


### ⚠ BREAKING CHANGES

* **ui:** the interface layout and access points change. The start view is simpler, the Actions and Export menus are anchored to the top bar, Settings opens as a full view with section navigation, panels open as dialogs (bottom sheets on phones), and some commands moved into the nearest menu. No feature, setting, command or stored data is removed.

### Features

* **collections:** apply the DeckMark 4 table and board views design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **desktop:** restyle the disk links dialog to the frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **desktop:** restyle the Git changes dialog to the frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **desktop:** restyle the quick capture window to the frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **docs:** apply the DeckMark 4 documentation check design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **docs:** apply the DeckMark 4 documentation site export design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** restyle Edit mode and add the link chord and keyboard bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **export:** apply the DeckMark 4 export profiles dialog ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **graph:** show the existing text view beside the graph and apply the DeckMark 4 graph design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **import:** apply the DeckMark 4 import progress and report card ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **library:** apply the DeckMark 4 library table with a stacked fallback ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **new-document:** apply the DeckMark 4 dialog design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **palette:** apply the DeckMark 4 palette design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** apply the template frames to the prompt and new document dialog ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle diff, version history and disk conflict ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle document properties and add the phone sheet frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle editorial comments to the frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle linked content blocks to the frame ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle the assistant drawer and show the disabled error text ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **panels:** restyle the local search index panel ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **projects:** apply the DeckMark 4 move or copy dialog ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **projects:** apply the DeckMark 4 projects dialog and tree rows ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **prompt:** apply the DeckMark 4 dialog design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **search:** apply the DeckMark 4 search design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **settings:** list the link chord in the writing shortcuts ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **settings:** show Settings as a full view with section pages ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** apply the DeckMark 4 frame, menus and phone bars ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** keep the phone bottom bar under Settings ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** move the Show preview toggle into the top bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** restyle the status bar and the Contents panel ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** write the save state in words in the top bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** apply the DeckMark 4 deck editor and present frames ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** apply the properties frame to the slide inspector ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** apply the source panel frame to the source editor ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** show Presentation created as a toast ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **snippets:** apply the DeckMark 4 two-column snippets design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **toast:** apply the DeckMark 4 toast design and placement ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **trash:** show the trash as a sidebar footer row ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add anchored menu ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add breakpoint classes ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add DeckMark 4 design tokens ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add DeckMark 4 primitives ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add group titles and a Width submenu to the anchored menus ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** add the phone sheet pattern for the library and project panels ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** redesign the interface for DeckMark 4 ([#944](https://github.com/ThomasCrouzet/deckmark/issues/944)) ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **welcome:** simplify the start view to the DeckMark 4 frames ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **workspaces:** apply the DeckMark 4 dialog design ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))


### Bug Fixes

* **ai:** show the catalog text when local inference is not available ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **desktop:** give the linked project actions and link issues the frame layout ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **desktop:** show field focus as the border only ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** add the Close button to the phone insert sheet ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** cancel the keyboard bar frame on cleanup ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** draw Mermaid diagrams with the Paper and Graphite tokens ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** fill the pane below 600 px in Read and Source ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** fill the pane below 600 px with 20 px gutters ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** fit the phone and tablet editor frames ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** guard the block insert at document depth ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** hide the scroll buttons while the Source find panel is open ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** hold viewport listeners only while a touch editor has focus ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** put the Contents column back only before a sibling of its home ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** read the keyboard inset from the layout, not the visual viewport ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** remove the slash sheet close button listeners on teardown ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** show heading marks and list markers in the SynKey color ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** show the code language picker and stop table hyphenation ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** show the whole slash menu list at 900 px ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **editor:** use the frame tile size in the phone insert sheet ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **git:** show about twelve diff rows in a short window ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **import:** place the import card at the end of the work column ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **import:** put each issue reason under its file name ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **menu:** apply the palette availability rules to the More menu ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **menu:** keep menus inside the viewport and add the phone sheet head ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **menu:** pin All commands at the foot of the phone more sheet ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **overlays:** show a field label in the passphrase prompts ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **palette:** select a row only when the pointer moves ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **palette:** use the frame icons for reopen, Save As, HTML and site rows ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **projects:** add the close button to the move dialog header ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **projects:** give the project document name the full tree row width ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **prompt:** format the Esc hint through formatKbd ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **properties:** show touch values in the UI sans ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **read:** keep the annotation toolbar above the width handle ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **read:** use touch table text size in Read mode ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **scripts:** wait for the service worker in the capture helper ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **search:** give the phone scope chips a full touch target ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **settings:** draw the registered shortcut line in Ink ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **settings:** keep 44 px segment options on the phone ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **settings:** keep the offline retry button at its own width ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** fill hidden focus mode columns with the page color ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** fit the brand and the bottom bar labels at 160 px ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** give the preview toggle a 44 px target on touch top bars ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** keep a 64 px title in the 160 px top bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** keep the disk and save states whole in a narrow status bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** keep the save state clear of the mode switch ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** mark the phone bars as the toast anchor ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** remove the coarse pointer listener on teardown ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** use the z-index token for the bottom bar over Settings ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** wrap the top bar below 240 px ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shell:** wrap the welcome title inside its column at 160 px ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **shortcuts:** keep a stored Mod+Shift+K binding at load ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **sidebar:** keep the selection actions on one row ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** fill the stage in Present and stack phone notes ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** keep the notes on one row in phone landscape ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** keep the presenter view margin and text tool ink ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** show one export state in the deck editor ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** show the Present notices over the stage ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **slides:** wrap the phone notes row when the label is long ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **snippets:** keep each filter label whole ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **source:** keep Source mode headings at weight 600 ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** announce the offline state on the start view ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** keep the counts width only on bars from 560 px ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** let the backup label give way on a tablet status bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** let the backup label truncate before the save state ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** shorten the backup label on a tablet status bar ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **status:** underline the Retry save button ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **toast:** center toasts on the work column next to the slide inspector ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **toolbar:** open the Export and More menus from the arrow keys ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** give field primitives one focus ring ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** measure the toast anchor again when the safe insets change ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** open the submenu at the start side of an end-anchored menu ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** paint the New file dialog with the Raised token ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **ui:** use a whole pixel line height for dialog titles ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **welcome:** keep the phone primary fill inside its button ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))
* **welcome:** use touch button style for the phone choices ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))


### Performance Improvements

* **editor:** anchor the find panel rule to the content column ([198353d](https://github.com/ThomasCrouzet/deckmark/commit/198353dc09b14e945c8970a9e9cc212e61e43518))

## [3.1.0](https://github.com/ThomasCrouzet/deckmark/compare/v3.0.1...v3.1.0) (2026-12-18)


### Features

* **a11y:** add document h1 headings and dialog title headings ([#841](https://github.com/ThomasCrouzet/deckmark/issues/841)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **cli:** attach the CLI and MCP archive to releases ([#748](https://github.com/ThomasCrouzet/deckmark/issues/748)) ([23648f7](https://github.com/ThomasCrouzet/deckmark/commit/23648f7a3b3792735ebeb04d4b68bbb3b33272cd))
* **pwa:** add an install entry and an iOS Add to Home Screen hint ([#857](https://github.com/ThomasCrouzet/deckmark/issues/857)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** generate iOS launch images for the installed app ([#858](https://github.com/ThomasCrouzet/deckmark/issues/858)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))


### Bug Fixes

* **a11y:** keep one level-one heading per view ([#841](https://github.com/ThomasCrouzet/deckmark/issues/841)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **collection:** format the updated timestamp with the app locale ([#883](https://github.com/ThomasCrouzet/deckmark/issues/883)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** hide Windows verbatim path prefixes in the UI ([#864](https://github.com/ThomasCrouzet/deckmark/issues/864)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** keep revoked native roots apart from registry read failures ([#868](https://github.com/ThomasCrouzet/deckmark/issues/868)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** keep the internal reason of native project failures ([#868](https://github.com/ThomasCrouzet/deckmark/issues/868)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** lock capability I/O per path and type command task errors ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** make the Linux Edit and window menu items work ([#866](https://github.com/ThomasCrouzet/deckmark/issues/866)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** reject Windows reserved names in disk rename ([#869](https://github.com/ThomasCrouzet/deckmark/issues/869)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** release path lock entries when handles drop together ([#933](https://github.com/ThomasCrouzet/deckmark/issues/933)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** report close guard installation failure as a warning ([#867](https://github.com/ThomasCrouzet/deckmark/issues/867)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** return typed native errors and keep disk I/O off async threads ([#868](https://github.com/ThomasCrouzet/deckmark/issues/868), [#870](https://github.com/ThomasCrouzet/deckmark/issues/870)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **desktop:** stop exposing the update commands until updates ship ([#865](https://github.com/ThomasCrouzet/deckmark/issues/865)) ([23648f7](https://github.com/ThomasCrouzet/deckmark/commit/23648f7a3b3792735ebeb04d4b68bbb3b33272cd))
* **desktop:** use typed native errors in project callers ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **dialog:** raise close buttons and search toggles to 24 px ([#902](https://github.com/ThomasCrouzet/deckmark/issues/902)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **dialogs:** raise small labels and notes to 12 px ([#896](https://github.com/ThomasCrouzet/deckmark/issues/896)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **e2e:** read the repaired file after the save completes ([#940](https://github.com/ThomasCrouzet/deckmark/issues/940)) ([fa41c9e](https://github.com/ThomasCrouzet/deckmark/commit/fa41c9ecd1f1177e3761b4ab33342092c34951a1))
* **e2e:** wait for the offline extras before the negative line reload ([#938](https://github.com/ThomasCrouzet/deckmark/issues/938)) ([fa41c9e](https://github.com/ThomasCrouzet/deckmark/commit/fa41c9ecd1f1177e3761b4ab33342092c34951a1))
* **e2e:** wait for the present scale before measuring the landscape canvas ([#937](https://github.com/ThomasCrouzet/deckmark/issues/937)) ([23648f7](https://github.com/ThomasCrouzet/deckmark/commit/23648f7a3b3792735ebeb04d4b68bbb3b33272cd))
* **editor:** debounce Mermaid previews and prove the diagram cache ([#922](https://github.com/ThomasCrouzet/deckmark/issues/922)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** debounce WYSIWYG Mermaid previews and share their diagram cache ([#922](https://github.com/ThomasCrouzet/deckmark/issues/922)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** decorate the selection toolbar before Alt+F10 ([#901](https://github.com/ThomasCrouzet/deckmark/issues/901)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** do not serialize an empty image block as markdown ([#893](https://github.com/ThomasCrouzet/deckmark/issues/893)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** keep bare URLs bare while typing next to them ([#919](https://github.com/ThomasCrouzet/deckmark/issues/919)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** keep empty alt for real images at the default ratio ([#893](https://github.com/ThomasCrouzet/deckmark/issues/893)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** keep labeled links inclusive while ending bare URLs ([#919](https://github.com/ThomasCrouzet/deckmark/issues/919)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** leave a focused table control on Tab ([#900](https://github.com/ThomasCrouzet/deckmark/issues/900)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** make table and block handles keyboard reachable ([#900](https://github.com/ThomasCrouzet/deckmark/issues/900)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** make table and block handles keyboard reachable and 24 px ([#900](https://github.com/ThomasCrouzet/deckmark/issues/900)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** match source mode Escape then Tab focus release in WYSIWYG ([#839](https://github.com/ThomasCrouzet/deckmark/issues/839)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** put the caret after a divider inserted from the slash menu ([#892](https://github.com/ThomasCrouzet/deckmark/issues/892)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** reach the selection formatting toolbar by keyboard ([#901](https://github.com/ThomasCrouzet/deckmark/issues/901)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** release Tab to visible controls in document order ([#839](https://github.com/ThomasCrouzet/deckmark/issues/839)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **editor:** return focus to the editor after a table handle selects a row ([#900](https://github.com/ThomasCrouzet/deckmark/issues/900)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **export:** announce a Markdown export in a polite status toast ([#906](https://github.com/ThomasCrouzet/deckmark/issues/906)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **frontmatter:** reject malformed YAML and fall back to the file name ([#849](https://github.com/ThomasCrouzet/deckmark/issues/849)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **headers:** add nosniff and no-referrer response headers ([#890](https://github.com/ThomasCrouzet/deckmark/issues/890)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **i18n:** keep English active until a locale dictionary loads ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **i18n:** keep error and fallback text in the active language ([#884](https://github.com/ThomasCrouzet/deckmark/issues/884)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **i18n:** load full locale dictionaries after first render ([#877](https://github.com/ThomasCrouzet/deckmark/issues/877)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **import:** accept quoted front matter and warn when YAML is invalid ([#849](https://github.com/ThomasCrouzet/deckmark/issues/849)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **import:** accept quoted YAML mapping keys in front matter ([#849](https://github.com/ThomasCrouzet/deckmark/issues/849)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **import:** close double-quoted scalars after escaped backslashes ([#849](https://github.com/ThomasCrouzet/deckmark/issues/849)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **import:** focus the import report heading and announce its summary ([#904](https://github.com/ThomasCrouzet/deckmark/issues/904)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **import:** focus the import report only when it needs attention ([#904](https://github.com/ThomasCrouzet/deckmark/issues/904)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **layout:** restore the docked sidebar after iPad Split View ([#913](https://github.com/ThomasCrouzet/deckmark/issues/913)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** give links graph nodes a 44 px touch target ([#909](https://github.com/ThomasCrouzet/deckmark/issues/909)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** hide the welcome shortcut legend on touch tablets ([#905](https://github.com/ThomasCrouzet/deckmark/issues/905)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** keep editor caret and dialogs above the software keyboard ([#856](https://github.com/ThomasCrouzet/deckmark/issues/856)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** keep source editor text at 16 px on touch ([#915](https://github.com/ThomasCrouzet/deckmark/issues/915)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** keep the snippets panel title readable on narrow phones ([#907](https://github.com/ThomasCrouzet/deckmark/issues/907)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** raise secondary panel controls to 44 px on touch ([#910](https://github.com/ThomasCrouzet/deckmark/issues/910)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** raise status bar and title metadata to 12 px ([#840](https://github.com/ThomasCrouzet/deckmark/issues/840)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** raise the Read mode annotate button to 44 px on touch ([#843](https://github.com/ThomasCrouzet/deckmark/issues/843)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **mobile:** wrap command palette labels on narrow phones ([#853](https://github.com/ThomasCrouzet/deckmark/issues/853)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **palette:** remove the duplicate chord from Save to disk ([#845](https://github.com/ThomasCrouzet/deckmark/issues/845)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **palette:** run a command when Enter is pressed while the palette loads ([d6bec38](https://github.com/ThomasCrouzet/deckmark/commit/d6bec3807135c1c8f5d32c4ddb11b368edd0fb21))
* **perf:** measure native startup from the ready WebDriver ([#935](https://github.com/ThomasCrouzet/deckmark/issues/935)) ([23648f7](https://github.com/ThomasCrouzet/deckmark/commit/23648f7a3b3792735ebeb04d4b68bbb3b33272cd))
* **presentation:** keep the phone slide canvas usable with touch field sizing ([#910](https://github.com/ThomasCrouzet/deckmark/issues/910)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **presentation:** separate slides on isolated dash rules only ([#917](https://github.com/ThomasCrouzet/deckmark/issues/917)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **print:** show only the document when the browser prints the app ([#894](https://github.com/ThomasCrouzet/deckmark/issues/894)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **projects:** queue panel operations instead of dropping them while busy ([#941](https://github.com/ThomasCrouzet/deckmark/issues/941)) ([3c1127b](https://github.com/ThomasCrouzet/deckmark/commit/3c1127bab51432b6d2495394b926b8e906497f7d))
* **pwa:** hide the iOS install hint on wide tablet viewports ([#857](https://github.com/ThomasCrouzet/deckmark/issues/857)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** keep install state consistent when the prompt rejects ([#857](https://github.com/ThomasCrouzet/deckmark/issues/857)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** stop publishing the service worker source maps ([#878](https://github.com/ThomasCrouzet/deckmark/issues/878)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** version and clean optional offline extras caches per build ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **release:** staple the macOS application before the disk image ([#824](https://github.com/ThomasCrouzet/deckmark/issues/824)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **render:** serve one KaTeX font set from the static precache ([#873](https://github.com/ThomasCrouzet/deckmark/issues/873)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **settings:** apply preference changes from other tabs ([#920](https://github.com/ThomasCrouzet/deckmark/issues/920)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **settings:** persist focus only from explicit toggles ([#920](https://github.com/ThomasCrouzet/deckmark/issues/920)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **sidebar:** keep aria-current and selection ARIA states separate ([#898](https://github.com/ThomasCrouzet/deckmark/issues/898)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **slides:** fit phone and tablet editor chrome and toolbars ([#911](https://github.com/ThomasCrouzet/deckmark/issues/911), [#903](https://github.com/ThomasCrouzet/deckmark/issues/903), [#895](https://github.com/ThomasCrouzet/deckmark/issues/895), [#842](https://github.com/ThomasCrouzet/deckmark/issues/842), [#914](https://github.com/ThomasCrouzet/deckmark/issues/914)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **slides:** keep the empty selection toolbar reachable by keyboard ([#911](https://github.com/ThomasCrouzet/deckmark/issues/911)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **slides:** split only on unindented slide separators ([#917](https://github.com/ThomasCrouzet/deckmark/issues/917)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **styles:** replace raw z-index values with named tokens ([#888](https://github.com/ThomasCrouzet/deckmark/issues/888)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **toast:** label the trash undo action as Undo ([#847](https://github.com/ThomasCrouzet/deckmark/issues/847)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **ui:** ignore Escape while an IME is composing ([#886](https://github.com/ThomasCrouzet/deckmark/issues/886)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))


### Performance Improvements

* **i18n:** load only the active locale outside the boot chunk ([#877](https://github.com/ThomasCrouzet/deckmark/issues/877)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** gate the optional Mermaid precache by connection ([#875](https://github.com/ThomasCrouzet/deckmark/issues/875)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **pwa:** preload the page route nodes from the static shell ([#876](https://github.com/ThomasCrouzet/deckmark/issues/876)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))
* **render:** load KaTeX only for notes that contain math ([#874](https://github.com/ThomasCrouzet/deckmark/issues/874)) ([e4e813b](https://github.com/ThomasCrouzet/deckmark/commit/e4e813b92281821eebb4889698897a47267b689d))

## [3.0.1](https://github.com/ThomasCrouzet/deckmark/compare/v3.0.0...v3.0.1) (2026-12-17)


### Bug Fixes

* **a11y:** add a 3:1 pressed indicator to Settings segmented controls ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **a11y:** expose the slash menu with the combobox and listbox pattern ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **a11y:** keep toasts above modal panels ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **a11y:** make the document tab close button at least 24 pixels wide ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **a11y:** raise the selected mode switch contrast and add a non-color cue ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **db:** flush and close the stale tab on schema upgrades ([#882](https://github.com/ThomasCrouzet/deckmark/issues/882)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **desktop:** add a no-replace rename fallback for FAT volumes ([#862](https://github.com/ThomasCrouzet/deckmark/issues/862)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **desktop:** allow case-only disk renames ([#861](https://github.com/ThomasCrouzet/deckmark/issues/861)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **desktop:** force quit when the close guard does not answer ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **desktop:** route native Quit through the close guard ([#860](https://github.com/ThomasCrouzet/deckmark/issues/860)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **desktop:** skip non-UTF-8 argv paths at launch ([#859](https://github.com/ThomasCrouzet/deckmark/issues/859)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **editor:** let Ctrl+/ reach the Source mode command in CodeMirror ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **export:** guard localStorage access for export profiles ([#881](https://github.com/ThomasCrouzet/deckmark/issues/881)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **export:** show an error when activating a profile fails ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** fill the screen in landscape presentation ([#851](https://github.com/ThomasCrouzet/deckmark/issues/851)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** give the collection table room on small screens ([#908](https://github.com/ThomasCrouzet/deckmark/issues/908)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** keep the save state readable in the phone status bar ([#852](https://github.com/ThomasCrouzet/deckmark/issues/852)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** keep the screen awake during a presentation ([#855](https://github.com/ThomasCrouzet/deckmark/issues/855)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** let wide tables scroll in Read mode ([#850](https://github.com/ThomasCrouzet/deckmark/issues/850)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** navigate present mode with swipe and edge tap ([#854](https://github.com/ThomasCrouzet/deckmark/issues/854)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **mobile:** show a way back from an unknown path ([#912](https://github.com/ThomasCrouzet/deckmark/issues/912)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **presentation:** keep edge taps on interactive slide content local ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **presentation:** reacquire the wake lock after a browser release ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **presentation:** remove Mod-/ from the source editor keymap ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **shortcuts:** give Panel and Edit mode chords that do not clash with formatting ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **shortcuts:** toggle the panel from active editors ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **storage:** show quota guidance for Dexie quota errors ([#879](https://github.com/ThomasCrouzet/deckmark/issues/879)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **table:** fold excess body cells instead of dropping them ([#918](https://github.com/ThomasCrouzet/deckmark/issues/918)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **table:** ignore excess body cells at the GFM header width ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **table:** keep excess source cells through a body edit ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **welcome:** align signing claims and desktop edition copy ([#844](https://github.com/ThomasCrouzet/deckmark/issues/844), [#863](https://github.com/ThomasCrouzet/deckmark/issues/863)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))


### Performance Improvements

* **boot:** load draft hook modules in parallel ([#872](https://github.com/ThomasCrouzet/deckmark/issues/872)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **editor:** cut WYSIWYG open time on large notes ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))
* **sidebar:** avoid quadratic tag lookup during typing ([#871](https://github.com/ThomasCrouzet/deckmark/issues/871)) ([b3ddc6c](https://github.com/ThomasCrouzet/deckmark/commit/b3ddc6c6d13b38fe955128a6496a538a04467fe2))

## [3.0.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.8.3...v3.0.0) (2026-12-05)


### Features

* **desktop:** publish the desktop installers in the stable release: a notarized macOS disk image, a keyless Sigstore signature of SHA256SUMS and build provenance attestations for every installer ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **ui:** remove the Beta label from the desktop app ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))


### Bug Fixes

* **editor:** update Milkdown to 7.23.1 and port the image patch ([#813](https://github.com/ThomasCrouzet/deckmark/issues/813), [#799](https://github.com/ThomasCrouzet/deckmark/issues/799)) ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **a11y:** include the visible sidebar text in each accessible name ([#815](https://github.com/ThomasCrouzet/deckmark/issues/815)) ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **a11y:** keep the library card name on an empty overlay control ([#815](https://github.com/ThomasCrouzet/deckmark/issues/815)) ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **e2e:** read the durable signal in three flaky browser specs ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** hold the block handle viewport listeners only while it is visible ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep a prose line after a table when a row gains empty cells ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep a space at a line end in the saved source ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep the Enter that follows an IME composition on WebKit ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep the escape where a literal space would change the document ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep the file newline when the source fallback appends blocks ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** keep the focused source field above the action row ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** scope the composition Enter release to its own editor ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **slides:** name slide thumbnails from their visible content ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **status-bar:** keep one line so a save label change cannot move the view ([#811](https://github.com/ThomasCrouzet/deckmark/issues/811)) ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **ui:** show the command palette dialog before its module arrives ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **ui:** keep keys typed while the command palette loads


### Security

* **deps:** patch the open development dependency advisories (cross-spawn, glob, minimatch, terser, ws)


### Performance Improvements

* **editor:** read the shortcut key before the dialog scan ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))
* **editor:** watch only the outline headings near the viewport ([#812](https://github.com/ThomasCrouzet/deckmark/issues/812), [#808](https://github.com/ThomasCrouzet/deckmark/issues/808)) ([888db84](https://github.com/ThomasCrouzet/deckmark/commit/888db84d611ede0dd5902a210ec2c8d1f8f353a8))

## [2.8.3](https://github.com/ThomasCrouzet/deckmark/compare/v2.8.2...v2.8.3) (2026-12-02)


### Bug Fixes

* **projects:** clear the drop overlay when a project row accepts the files ([#794](https://github.com/ThomasCrouzet/deckmark/issues/794)) ([f816d98](https://github.com/ThomasCrouzet/deckmark/commit/f816d98e5e04aa4b801ec5f0f35cfbf9de25ca46))
* **statusbar:** keep the save age label current on svelte 5.59 ([#797](https://github.com/ThomasCrouzet/deckmark/issues/797)) ([f816d98](https://github.com/ThomasCrouzet/deckmark/commit/f816d98e5e04aa4b801ec5f0f35cfbf9de25ca46))

## [2.8.2](https://github.com/ThomasCrouzet/deckmark/compare/v2.8.1...v2.8.2) (2026-12-02)


### Bug Fixes

* **deps:** apply the current dependency proposals and two security updates ([f3fcdbe](https://github.com/ThomasCrouzet/deckmark/commit/f3fcdbeb21da81a15304b346a7014e13914a29b7))

## [2.8.1](https://github.com/ThomasCrouzet/deckmark/compare/v2.8.0...v2.8.1) (2026-12-02)


### Bug Fixes

* **e2e:** wait for the visual editor element before asserting its state ([cfbc6f8](https://github.com/ThomasCrouzet/deckmark/commit/cfbc6f8b60aa890c008b601b0e1f481add921c9f))
* **presentation:** correct the scroll only for an edited control ([cfbc6f8](https://github.com/ThomasCrouzet/deckmark/commit/cfbc6f8b60aa890c008b601b0e1f481add921c9f))
* **presentation:** keep the focused field reachable after a box shrink ([cfbc6f8](https://github.com/ThomasCrouzet/deckmark/commit/cfbc6f8b60aa890c008b601b0e1f481add921c9f))

## [2.8.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.7.0...v2.8.0) (2026-11-29)


### Features

* **desktop:** sign and notarize the macOS installer and publish a Homebrew cask ([8311be4](https://github.com/ThomasCrouzet/deckmark/commit/8311be40aad068e94084ce2908758fec5e03cd5e))


### Bug Fixes

* **desktop:** find the signed application from the job directory ([81b2f09](https://github.com/ThomasCrouzet/deckmark/commit/81b2f09e2580eced58900cfb3f3cdce954e1b08f))
* **desktop:** update curve25519-dalek to 5.1.0 for RUSTSEC-2026-0620 ([c01d0a1](https://github.com/ThomasCrouzet/deckmark/commit/c01d0a1709d23bd372612d0d6d22493ccbd8fecf))

## [2.7.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.6.1...v2.7.0) (2026-11-28)


### Features

* **editor:** follow wiki links in Edit mode and fix the demo instruction ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **i18n:** rename the editions to DeckMark Web and DeckMark Desktop (Beta) ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** add a first-visit home state with the product pitch ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** align the static home state with the first-visit view ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** redesign the first-visit view around a product figure ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))


### Bug Fixes

* **backup:** keep notes with control characters exportable and name every limit ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **backup:** use the shared download helper for backup files ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **docs-site:** publish only inert file types ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **editor:** keep the caret that a key places right after a focus event ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **editor:** read a DOM caret that a script sets just before the focus ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **editor:** sync the state selection before input and handle Cmd+Up/Down ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **export:** use the edition project budget for the library ZIP ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **i18n:** clean the French catalog leftovers ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** polish the first-visit state ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** polish the first-visit view ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** render the home view once the library state is known ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **landing:** stop the kicker from repeating the heading ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **library:** give the durable metadata key the same titles as the live index ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **library:** keep the metadata projection on close and wait for durable state in tests ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **seo:** use absolute og:image and twitter:image URLs ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))
* **toasts:** keep the focused control in view when a notice resizes a dialog stack ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))


### Performance Improvements

* **links:** build the project wiki index once for the link report ([3a45cc3](https://github.com/ThomasCrouzet/deckmark/commit/3a45cc34abbd2bf50a2289c85d671222a57acfe2))

## [2.6.1](https://github.com/ThomasCrouzet/deckmark/compare/v2.6.0...v2.6.1) (2026-11-27)


### Bug Fixes

* **ci:** pin the Playwright 1.65.1 browser image ([498a6ea](https://github.com/ThomasCrouzet/deckmark/commit/498a6ea4f8033dc47f7823e3390b577a8836f2b2))
* **deps:** update cookie to 0.18.3 for RUSTSEC-2026-0594 ([d7e01a4](https://github.com/ThomasCrouzet/deckmark/commit/d7e01a4e2dbecd4ba340539deaac0ba233a10656))
* **editor:** let code blocks return to plain text ([abbf454](https://github.com/ThomasCrouzet/deckmark/commit/abbf4540917d10e16abe02531793af332a7dcc83)), closes [#775](https://github.com/ThomasCrouzet/deckmark/issues/775)
* **editor:** move the caret to the document boundary in the editor state ([e9efb5f](https://github.com/ThomasCrouzet/deckmark/commit/e9efb5f30f59543efb6b396cf00394f145472ca0)), refs [#769](https://github.com/ThomasCrouzet/deckmark/issues/769)
* **scroll-nav:** keep Alt+End at the real bottom of a virtualized note ([97eefcb](https://github.com/ThomasCrouzet/deckmark/commit/97eefcbb3c4642606e103a303b895224e1cdf206))

## [2.6.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.6...v2.6.0) (2026-11-22)


### Features

* **site:** make the home state indexable and linked ([06bdca8](https://github.com/ThomasCrouzet/deckmark/commit/06bdca8c5b8fb7c7efda30f0e4521c69dc2120a0))


### Bug Fixes

* **a11y:** keep the pressed slide toolbar AA in the light theme ([e1eed61](https://github.com/ThomasCrouzet/deckmark/commit/e1eed6187f6425a4594fd4eaf89e28ac61f2e0a0))
* **app:** wiki cursor warning, ELK stub, iframe sandbox, docs-site CSP, version display ([29c8767](https://github.com/ThomasCrouzet/deckmark/commit/29c87672019b15ab24682ccb91620923eeaf1be9))
* **ci:** preserve the deferred KaTeX patch bytes on Windows checkouts ([f508a5d](https://github.com/ThomasCrouzet/deckmark/commit/f508a5dcb8cb99691a48b8943ba8d77facd93a02))
* **comments:** honor a close request during the comment save ([625e217](https://github.com/ThomasCrouzet/deckmark/commit/625e2174751f6d58c944af7836f45d7b720bb5e0))
* **deps:** update url to 2.5.9 for RUSTSEC-2026-0592 ([eb9d929](https://github.com/ThomasCrouzet/deckmark/commit/eb9d9293036f26e408096d0c8cea85c629802a3e))
* **dialogs:** keep the creation card text laid out at 200 percent zoom ([28e11c9](https://github.com/ThomasCrouzet/deckmark/commit/28e11c9102dff2096910190071190c49cbe8262d))
* **e2e:** match the ELK-free build contract and guard stale fullscreen events ([3628c05](https://github.com/ThomasCrouzet/deckmark/commit/3628c0554ad723cfd4594c74b512e3c8583bc9c7))
* **editor:** keep caret focus across modes, guard unsaved data, AZERTY chords ([e624ac4](https://github.com/ThomasCrouzet/deckmark/commit/e624ac4d0bc3c88f0c89f74f1a8b5d4a8ca52a62))
* **editor:** keep the source viewport at the document head on a mode switch ([fc4f694](https://github.com/ThomasCrouzet/deckmark/commit/fc4f694919685854f87cf1cd1f25f03093aeafb1))
* **i18n:** unify French register to vous and fix visible terms ([538893b](https://github.com/ThomasCrouzet/deckmark/commit/538893b7c564c86d6e0bef5450be0071108cf734))
* **presentation:** end the presentation when WebKit reports one fullscreen loss ([cde389c](https://github.com/ThomasCrouzet/deckmark/commit/cde389c1d696be80aae92bfc6663ee24007f906b))
* **presentation:** ignore late fullscreen exits from a previous session ([d5c5aa6](https://github.com/ThomasCrouzet/deckmark/commit/d5c5aa66d70c8646d43bfdefc867fc4ed965f611))
* **presentation:** keep a single dense tools row at every width and zoom ([d7c3286](https://github.com/ThomasCrouzet/deckmark/commit/d7c3286e5a479ed9685e321d124af3613fa95714))
* **presentation:** real fullscreen, inline text editing, identity survival ([91e9f34](https://github.com/ThomasCrouzet/deckmark/commit/91e9f342fab87e57297fb7ea7bb71b5a766a6379))
* **settings:** honest shortcut conflicts, trash purge deadlines, release name ([9020cfa](https://github.com/ThomasCrouzet/deckmark/commit/9020cfa28b521e3c2c9ea64b7f38c92a491ae139))
* **split:** keep the preview in step with the caret line ([79223b2](https://github.com/ThomasCrouzet/deckmark/commit/79223b2ff0b109eb2e36dce34558e9ee69dd051b))
* **ui:** distinct glyphs for save and export actions across surfaces ([5bbd15d](https://github.com/ThomasCrouzet/deckmark/commit/5bbd15dc07f5f0014ce3488a4bc8ce5607ca5b6a))
* **ui:** honest per-document status, no forced mode persistence, touch targets ([bad690f](https://github.com/ThomasCrouzet/deckmark/commit/bad690f1410aaf0821dbb5a7d6b93c97a09b2736))
* **ui:** restore focus to the Settings control that opened a prompt ([2277b80](https://github.com/ThomasCrouzet/deckmark/commit/2277b80d2309d484550656202a924ce0b3d5334d))
* **ui:** unified column grid, dialog tokens, mobile focus ([34abf8a](https://github.com/ThomasCrouzet/deckmark/commit/34abf8a1947b8a7de6d56e207b8ef5b4411c1b90))


### Performance Improvements

* **pwa:** re-offer updates on foreground, lazy-load FR and KaTeX, honest security docs ([0e18049](https://github.com/ThomasCrouzet/deckmark/commit/0e180496fa52faa5a1a90734febf78f812cacc6d))

## [2.5.6](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.5...v2.5.6) (2026-11-20)


### Bug Fixes

* **benchmark:** keep fixture bytes on Windows checkouts ([e707a86](https://github.com/ThomasCrouzet/deckmark/commit/e707a86d3317eff8550d01c301b98c77dacc6f11))
* **editor:** keep a padded table cell on the scoped route ([9fc26ff](https://github.com/ThomasCrouzet/deckmark/commit/9fc26ff7d715bd4e5c27e4e575a4c1368b532431))


### Performance Improvements

* **benchmark:** gate mixed note typing and the publish block ([cfc9c01](https://github.com/ThomasCrouzet/deckmark/commit/cfc9c010b725cb1cb27e292e4a860f4baf80efda))
* **editor:** fix typing latency on large rendered notes ([5361148](https://github.com/ThomasCrouzet/deckmark/commit/53611480a82f72f10793168f6fceb8a9c798bcad))
* **editor:** gate paint containment on rendered structure ([7c2e49a](https://github.com/ThomasCrouzet/deckmark/commit/7c2e49a86e3700dbcba32345e04cce87e96527ae))
* **editor:** keep one containment sheet per mount ([3abf890](https://github.com/ThomasCrouzet/deckmark/commit/3abf890da0f9a49f26fcc134752aa9412cfd7dee))
* **editor:** keep structural paint containment on Chromium ([c3ece38](https://github.com/ThomasCrouzet/deckmark/commit/c3ece380f06c243f076180c8ec294f37b0ac8ab9))
* **editor:** scope the publish path for a large note ([9bf5a5d](https://github.com/ThomasCrouzet/deckmark/commit/9bf5a5d76bd3a5f9784ff52f03ad33cc0bb431c1))

## [2.5.5](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.4...v2.5.5) (2026-11-19)


### Bug Fixes

* **a11y:** keep the active snippet visible after filter changes ([#691](https://github.com/ThomasCrouzet/deckmark/issues/691)) ([f3152dd](https://github.com/ThomasCrouzet/deckmark/commit/f3152dda18b3b04a23819bcfa71c13f58ed0ceee)), closes [#610](https://github.com/ThomasCrouzet/deckmark/issues/610) [#611](https://github.com/ThomasCrouzet/deckmark/issues/611) [#622](https://github.com/ThomasCrouzet/deckmark/issues/622) [#631](https://github.com/ThomasCrouzet/deckmark/issues/631)
* **a11y:** size mode switch targets for hybrid pointers ([#697](https://github.com/ThomasCrouzet/deckmark/issues/697)) ([8bacd8f](https://github.com/ThomasCrouzet/deckmark/commit/8bacd8f8c2ce8e15b44a77efc7ea1b779658c13c))
* **comments:** keep the dialog inside the visual viewport ([#700](https://github.com/ThomasCrouzet/deckmark/issues/700)) ([ab7bef9](https://github.com/ThomasCrouzet/deckmark/commit/ab7bef9661f9f84ef5b85f30347e5790b9a5bf77)), closes [#600](https://github.com/ThomasCrouzet/deckmark/issues/600) [#604](https://github.com/ThomasCrouzet/deckmark/issues/604)
* **docs-check:** keep worker free of UI runes ([#659](https://github.com/ThomasCrouzet/deckmark/issues/659)) ([808faea](https://github.com/ThomasCrouzet/deckmark/commit/808faea5850491a263023f4144a1e2115cff53a2))
* **git:** clear a stale diff error and prove keyboard review ([#671](https://github.com/ThomasCrouzet/deckmark/issues/671)) ([267c5f8](https://github.com/ThomasCrouzet/deckmark/commit/267c5f87b2496d0a4560bb2e75d635eea44a357e))
* **history:** reload a version after it returns ([#654](https://github.com/ThomasCrouzet/deckmark/issues/654)) ([61fef0f](https://github.com/ThomasCrouzet/deckmark/commit/61fef0f863934eec2e7a64143360336f376f41cd))
* **presentation:** drop a filmstrip gesture on slide switch ([#692](https://github.com/ThomasCrouzet/deckmark/issues/692)) ([6b290c2](https://github.com/ThomasCrouzet/deckmark/commit/6b290c292cf1e2a38b6e942fb5cb0a10ce5101f5))
* **pwa:** keep fixed chrome inside safe areas ([#595](https://github.com/ThomasCrouzet/deckmark/issues/595)) ([#672](https://github.com/ThomasCrouzet/deckmark/issues/672)) ([2c92e29](https://github.com/ThomasCrouzet/deckmark/commit/2c92e29d721f999841aaaf40c507c81bdcc285e9))
* **pwa:** verify the emitted manifest identity at both base paths ([#674](https://github.com/ThomasCrouzet/deckmark/issues/674)) ([7f16a25](https://github.com/ThomasCrouzet/deckmark/commit/7f16a2534193409a51dda9acdbd97d736bede6bf))
* **semantic-search:** discard superseded index builds ([#657](https://github.com/ThomasCrouzet/deckmark/issues/657)) ([1e29598](https://github.com/ThomasCrouzet/deckmark/commit/1e29598f8287487359aa1eacf05b36c2203f2a35))
* **sidebar,touch:** keep focus when the last file closes ([#675](https://github.com/ThomasCrouzet/deckmark/issues/675)) ([6ba5263](https://github.com/ThomasCrouzet/deckmark/commit/6ba5263300810f8f1a21779a525a780a4d361a78))


### Performance Improvements

* attribute publication stalls to named stages ([#678](https://github.com/ThomasCrouzet/deckmark/issues/678)) ([f2699ef](https://github.com/ThomasCrouzet/deckmark/commit/f2699ef9ace2c8876a02e2ad8cba25af385f4c02))
* **autosave:** reuse the durable projection from accepted edit spans ([#681](https://github.com/ThomasCrouzet/deckmark/issues/681)) ([c9a23e7](https://github.com/ThomasCrouzet/deckmark/commit/c9a23e75599119c87a1c51ed23fbad4a1910cf41)), closes [#574](https://github.com/ThomasCrouzet/deckmark/issues/574)
* **backup:** bound collection, encoding and export cancellation ([#684](https://github.com/ThomasCrouzet/deckmark/issues/684)) ([efc679c](https://github.com/ThomasCrouzet/deckmark/commit/efc679c6e6d58eeca5853c6b24f109aa8c946e7d))
* define the shared source revision contract ([#682](https://github.com/ThomasCrouzet/deckmark/issues/682)) ([c914b43](https://github.com/ThomasCrouzet/deckmark/commit/c914b4381021ae6c806cf900e9671c4f9ea4495c)), closes [#345](https://github.com/ThomasCrouzet/deckmark/issues/345)
* **derived-state:** reuse authoritative edit spans across metadata and statistics ([#685](https://github.com/ThomasCrouzet/deckmark/issues/685)) ([5c5ff17](https://github.com/ThomasCrouzet/deckmark/commit/5c5ff17cf7b83aa1ef0efdc64f42b333c5b5a5b1))
* **editor:** bound mixed-format source restoration ([#677](https://github.com/ThomasCrouzet/deckmark/issues/677)) ([ef6d12d](https://github.com/ThomasCrouzet/deckmark/commit/ef6d12de3ffbb87b8036bde7508752aa21d170ad))
* **export:** stop archive compression on cancel ([#686](https://github.com/ThomasCrouzet/deckmark/issues/686)) ([5f51d5c](https://github.com/ThomasCrouzet/deckmark/commit/5f51d5c3045ae2fd073a5bfa8188e5f20d3465af))
* **storage:** measure the retained heap plateau and keep metadata across eviction ([#704](https://github.com/ThomasCrouzet/deckmark/issues/704)) ([bb2a49f](https://github.com/ThomasCrouzet/deckmark/commit/bb2a49f4a8d3a1f293a8dd55de793688b31d6d8c))
* **storage:** release closed document source across owners ([#683](https://github.com/ThomasCrouzet/deckmark/issues/683)) ([79068a9](https://github.com/ThomasCrouzet/deckmark/commit/79068a97ccf3f4cdb86209a4972a5b10e56668b3))
* **wysiwyg:** keep a mixed-format split local ([#699](https://github.com/ThomasCrouzet/deckmark/issues/699)) ([78e598d](https://github.com/ThomasCrouzet/deckmark/commit/78e598d4ddb2b665a01a727108c33b6406c01068)), closes [#327](https://github.com/ThomasCrouzet/deckmark/issues/327) [#350](https://github.com/ThomasCrouzet/deckmark/issues/350) [#572](https://github.com/ThomasCrouzet/deckmark/issues/572) [#345](https://github.com/ThomasCrouzet/deckmark/issues/345)
* **wysiwyg:** keep list and table edits local ([#705](https://github.com/ThomasCrouzet/deckmark/issues/705)) ([3930b96](https://github.com/ThomasCrouzet/deckmark/commit/3930b96beb1216c8b80e10d3d64d8780bcd9e410)), closes [#569](https://github.com/ThomasCrouzet/deckmark/issues/569) [#572](https://github.com/ThomasCrouzet/deckmark/issues/572)

## [2.5.4](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.3...v2.5.4) (2026-11-13)


### Bug Fixes

* **a11y,desktop:** listbox activation and native work-area bounds ([#610](https://github.com/ThomasCrouzet/deckmark/issues/610), [#611](https://github.com/ThomasCrouzet/deckmark/issues/611), [#612](https://github.com/ThomasCrouzet/deckmark/issues/612)) ([6f3a677](https://github.com/ThomasCrouzet/deckmark/commit/6f3a677ed5d0f6baead6ae876d8de0811322673a))
* **a11y,focus:** include native details summaries in the shared Tab trap ([#615](https://github.com/ThomasCrouzet/deckmark/issues/615)) ([4e70f6f](https://github.com/ThomasCrouzet/deckmark/commit/4e70f6ff34b2b5b2617312e6b782eea4a98ab3c0))
* **a11y:** activate the search result option directly ([#611](https://github.com/ThomasCrouzet/deckmark/issues/611)) ([84bc248](https://github.com/ThomasCrouzet/deckmark/commit/84bc248a43f4bfab804691694f360191b777e761))
* **a11y:** focus foreground dialogs and preserve visible restoration targets ([1db4dc0](https://github.com/ThomasCrouzet/deckmark/commit/1db4dc0e05aafceb5cff8a6d1c052ba913dbf0e5))
* **a11y:** move command palette pagination outside the listbox ([#610](https://github.com/ThomasCrouzet/deckmark/issues/610)) ([10539cb](https://github.com/ThomasCrouzet/deckmark/commit/10539cb5a7eb0cc0d3033269f2b4c954d67294ea))
* **a11y:** move initial focus into modal dialogs on open ([aa420f8](https://github.com/ThomasCrouzet/deckmark/commit/aa420f88c15fe309e733a1dc81330392b878cb72))
* **backup:** acknowledge the reminder only on explicit action or success ([#620](https://github.com/ThomasCrouzet/deckmark/issues/620)) ([2a27a42](https://github.com/ThomasCrouzet/deckmark/commit/2a27a4264a6288fd7a64abca861f93502587f7f8))
* **capture:** fence pending template work on edits and teardown ([269d226](https://github.com/ThomasCrouzet/deckmark/commit/269d226147b42d2e99f9b6e9b695fcf7744c1caa))
* **capture:** reject late template results after input, reset, or switch ([d81139b](https://github.com/ThomasCrouzet/deckmark/commit/d81139b9520de277f3eada5c81be31a0fc93543f))
* **collections:** expose logical ARIA indices in virtualized tables ([#621](https://github.com/ThomasCrouzet/deckmark/issues/621)) ([1fb0690](https://github.com/ThomasCrouzet/deckmark/commit/1fb0690aa6056c82c67161f5549830cf950afdf8))
* **collections:** label the saved-view name field ([#627](https://github.com/ThomasCrouzet/deckmark/issues/627)) ([0cff6ef](https://github.com/ThomasCrouzet/deckmark/commit/0cff6ef7bc183186a65dd22509e52ca1135b6afa))
* **collections:** persist saved views before publishing and expose logical ARIA indices ([aeadc4c](https://github.com/ThomasCrouzet/deckmark/commit/aeadc4c5b6616c9bd1d45eebbec17970e3685136))
* **collections:** publish saved views only after a confirmed write ([#637](https://github.com/ThomasCrouzet/deckmark/issues/637)) ([ccda993](https://github.com/ThomasCrouzet/deckmark/commit/ccda9931408075cdb993ab2d39e885fdbbe7948f))
* **collections:** reject unreadable saved-view storage shapes ([#637](https://github.com/ThomasCrouzet/deckmark/issues/637)) ([02fafac](https://github.com/ThomasCrouzet/deckmark/commit/02fafacdc4fdda55a09be668abec819c76ac5a4f))
* **comments,ios:** keep touch form controls at 16px ([#600](https://github.com/ThomasCrouzet/deckmark/issues/600)) ([9c0ad39](https://github.com/ThomasCrouzet/deckmark/commit/9c0ad3965c909b588ccc9588195c66f2dbe8b3dc))
* **data-panels:** bind audit reports and recover from local operation failures ([c33216a](https://github.com/ThomasCrouzet/deckmark/commit/c33216a2ff86d293528ff417648062bfaae510e8))
* **desktop,capture:** ignore quick capture keys during IME composition ([#608](https://github.com/ThomasCrouzet/deckmark/issues/608)) ([9a13f7e](https://github.com/ThomasCrouzet/deckmark/commit/9a13f7e250423b5c47b301fd6d3572a7d30fc159))
* **desktop:** count decorations in the native work-area fit ([e01ee31](https://github.com/ThomasCrouzet/deckmark/commit/e01ee31aac5a5f889ccccbf8cfd499435a274e87))
* **desktop:** keep native windows inside the monitor work area ([#612](https://github.com/ThomasCrouzet/deckmark/issues/612)) ([a8a96dc](https://github.com/ThomasCrouzet/deckmark/commit/a8a96dce8d2089aba343c36db6f9c3f035297622))
* **dialogs,ios:** keep dialog controls inside the visual viewport ([#604](https://github.com/ThomasCrouzet/deckmark/issues/604)) ([95b141f](https://github.com/ThomasCrouzet/deckmark/commit/95b141f1e075f0afeeb2edba7cb861cc45f8f4c3))
* **dialogs:** keep the viewport action in the shared dialog module ([#604](https://github.com/ThomasCrouzet/deckmark/issues/604)) ([7308a7c](https://github.com/ThomasCrouzet/deckmark/commit/7308a7c4a3745a14a85fa784ca89b0135057f3e3))
* **docs-check:** bind each report to the audited project ([#636](https://github.com/ThomasCrouzet/deckmark/issues/636)) ([d283e1d](https://github.com/ThomasCrouzet/deckmark/commit/d283e1d36842c58cff2c8fcd7be4862499d1b6a1))
* **export-profiles:** add listbox arrow navigation and one tab stop ([#631](https://github.com/ThomasCrouzet/deckmark/issues/631)) ([88b9991](https://github.com/ThomasCrouzet/deckmark/commit/88b9991884f3b2ab23b5097e631385e51a55401a))
* **export-profiles:** keep the selected option visible and skip the scroll container tab stop ([#631](https://github.com/ThomasCrouzet/deckmark/issues/631)) ([4c9c93a](https://github.com/ThomasCrouzet/deckmark/commit/4c9c93a066a7a39f308259835cf2241b10256d57))
* **frontmatter:** keep parser string tokens out of the numeric editor ([#630](https://github.com/ThomasCrouzet/deckmark/issues/630)) ([9957cfd](https://github.com/ThomasCrouzet/deckmark/commit/9957cfd9ef7ace3ea71cb6145594a9887b97d6fc))
* **frontmatter:** preserve intermediate numeric input states ([#630](https://github.com/ThomasCrouzet/deckmark/issues/630)) ([06ee618](https://github.com/ThomasCrouzet/deckmark/commit/06ee618eff10e82fa1146fcc47d3a9e59ef45404))
* **git:** page long diffs and separate the native size limit ([66996bd](https://github.com/ThomasCrouzet/deckmark/commit/66996bd810bbbd217eb58af0524c824460ddb81e))
* **git:** reset the long-diff scroll and prove viewport reach ([f8a1271](https://github.com/ThomasCrouzet/deckmark/commit/f8a1271d3096ea0b5f535c1fec2bc65303b43434))
* **history:** settle a missing version body and keep the newest preview ([#633](https://github.com/ThomasCrouzet/deckmark/issues/633)) ([563607f](https://github.com/ThomasCrouzet/deckmark/commit/563607f8ab12786551dcbbb6bd1f5035b02ae031))
* **modals,focus:** honor the top-most Escape layer and trap native summaries ([b4f9c08](https://github.com/ThomasCrouzet/deckmark/commit/b4f9c08341d31883f9e4eaa50d0fc04585b45aca))
* **modals,mobile:** ignore the composition end key code 229 (623-F1) ([bbacd76](https://github.com/ThomasCrouzet/deckmark/commit/bbacd76cbd096f41109074f1fb2b3affb8ffb79d))
* **modals,mobile:** keep the Files drawer open when Escape cancels a nested prompt ([#614](https://github.com/ThomasCrouzet/deckmark/issues/614)) ([7961b4a](https://github.com/ThomasCrouzet/deckmark/commit/7961b4adbf44c6672c899928b35fcdc0b89f1e97))
* **native:** close title-edit and review evidence gaps ([25f6388](https://github.com/ThomasCrouzet/deckmark/commit/25f63881c1d97715eaef2faff0abde1195ea6c00))
* **navigation,keyboard:** scope note scroll shortcuts to the active note ([#607](https://github.com/ThomasCrouzet/deckmark/issues/607)) ([0cc5658](https://github.com/ThomasCrouzet/deckmark/commit/0cc56584af4ede31279364b299ad7cd7473bb0c3))
* **presentation,filmstrip:** clear cancelled reorder gestures ([#603](https://github.com/ThomasCrouzet/deckmark/issues/603)) ([ce88511](https://github.com/ThomasCrouzet/deckmark/commit/ce88511cc7d75ddb60dd1afd34f89ef23784f3c5))
* **presentation,responsive:** follow the editor width for the properties inspector ([#606](https://github.com/ThomasCrouzet/deckmark/issues/606)) ([2ceea94](https://github.com/ThomasCrouzet/deckmark/commit/2ceea9497207b16c853dee10a252ada96da2c518))
* **presentation:** keep source actions visible in short viewports ([f50b1cc](https://github.com/ThomasCrouzet/deckmark/commit/f50b1cc9520f766498e9a1a386efc04dff4162c9))
* **properties:** preserve numeric drafts and profile listbox focus ([d18dd79](https://github.com/ThomasCrouzet/deckmark/commit/d18dd79cee7f487d3d69308ca886a242d03b0474))
* **pwa,presentation:** iOS chrome, visual-viewport scroll and project manifest identity ([bcbe926](https://github.com/ThomasCrouzet/deckmark/commit/bcbe9268cd1918e4d9c0e5075c2a8547d250f833))
* **semantic-search:** show recoverable errors for rejected operations ([#632](https://github.com/ThomasCrouzet/deckmark/issues/632)) ([3065df4](https://github.com/ThomasCrouzet/deckmark/commit/3065df4cbc82bc52c573ba068f9026b1fad32189))
* **shortcuts,mac-web:** use the platform primary modifier for app commands ([#605](https://github.com/ThomasCrouzet/deckmark/issues/605)) ([e6cf6be](https://github.com/ThomasCrouzet/deckmark/commit/e6cf6be4ecc9c31780a128e685480fa2d28e84e0))
* **status:** keep selection counts and backup reminders current ([#619](https://github.com/ThomasCrouzet/deckmark/issues/619), [#620](https://github.com/ThomasCrouzet/deckmark/issues/620)) ([a097c28](https://github.com/ThomasCrouzet/deckmark/commit/a097c28ef7c3f1b10f2523b1329d230cbe344f10))
* **status:** reject stale selection counts and refresh backup reminders ([6181ba8](https://github.com/ThomasCrouzet/deckmark/commit/6181ba80d4df9f443bb7548bfd7036c26168f682))

## [2.5.3](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.2...v2.5.3) (2026-11-11)


### Bug Fixes

* **ai-context:** prevent context spoofing and bound preview work ([#584](https://github.com/ThomasCrouzet/deckmark/issues/584)) ([e27347d](https://github.com/ThomasCrouzet/deckmark/commit/e27347d4b9cc3dff7e77b3463d028287a970d9d4))
* **benchmark:** sample source typing twenty times so one stall cannot fail the gate ([#567](https://github.com/ThomasCrouzet/deckmark/issues/567)) ([babfff5](https://github.com/ThomasCrouzet/deckmark/commit/babfff5b70f4fc4094a2d5b3629b1daab9a3dc91))
* **projects:** close portable import, quota, folder ignore and MIME issues ([#583](https://github.com/ThomasCrouzet/deckmark/issues/583)) ([70a34be](https://github.com/ThomasCrouzet/deckmark/commit/70a34be86989f4ad4ad7d470df02af50fd3a6bf7))
* **web-platform:** idempotent PWA retries and retained download object URLs ([#591](https://github.com/ThomasCrouzet/deckmark/issues/591)) ([635d61b](https://github.com/ThomasCrouzet/deckmark/commit/635d61b3f9bb42bfc4d951bf75b531b47c1d5df1))


### Performance Improvements

* **metadata:** send revision deltas to the metadata worker ([#369](https://github.com/ThomasCrouzet/deckmark/issues/369)) ([#593](https://github.com/ThomasCrouzet/deckmark/issues/593)) ([d6a9d9e](https://github.com/ThomasCrouzet/deckmark/commit/d6a9d9efac9f503c9ee17af7aa9d6accd5af08fb))
* **native-projects:** bound refresh work and reconcile disk removals ([#592](https://github.com/ThomasCrouzet/deckmark/issues/592)) ([2a2978f](https://github.com/ThomasCrouzet/deckmark/commit/2a2978f616b9900224eea2fca56625495b43825d))
* **presentation:** index connector endpoints once per slide render ([#554](https://github.com/ThomasCrouzet/deckmark/issues/554)) ([#590](https://github.com/ThomasCrouzet/deckmark/issues/590)) ([fd8cca0](https://github.com/ThomasCrouzet/deckmark/commit/fd8cca03eeca67010551afca9cd61d761ed6bb2b))
* **stats:** defer large switches, coalesce selection reads and send edit deltas ([#586](https://github.com/ThomasCrouzet/deckmark/issues/586)) ([9b1f8af](https://github.com/ThomasCrouzet/deckmark/commit/9b1f8af869b9dab7ee7e680a2d868055e3c30ba8))
* **storage:** reuse durable draft projections on unchanged saves ([#574](https://github.com/ThomasCrouzet/deckmark/issues/574)) ([#581](https://github.com/ThomasCrouzet/deckmark/issues/581)) ([bf0c279](https://github.com/ThomasCrouzet/deckmark/commit/bf0c2796a6a6b848664136cd18292b767b387d3d))
* **wysiwyg,images:** decouple editor policy from image URI length and narrow the scoped guard ([#594](https://github.com/ThomasCrouzet/deckmark/issues/594)) ([2f8a415](https://github.com/ThomasCrouzet/deckmark/commit/2f8a41598f47d27aa0d251c3540c0d700c1f2b26))
* **wysiwyg:** bound image work for large notes ([#587](https://github.com/ThomasCrouzet/deckmark/issues/587)) ([5a51d0a](https://github.com/ThomasCrouzet/deckmark/commit/5a51d0ac155c226df95879f0e6af7b3649faaa92))
* **wysiwyg:** keep image-adjacent edits scoped and bound image identity keys ([#585](https://github.com/ThomasCrouzet/deckmark/issues/585)) ([80e4056](https://github.com/ThomasCrouzet/deckmark/commit/80e4056e96083653a6ff192a7aee9a4a7f21cc15))

## [2.5.2](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.1...v2.5.2) (2026-11-10)


### Bug Fixes

* **ai:** close patch atomicity, native cancellation and Web redirect gaps ([#542](https://github.com/ThomasCrouzet/deckmark/issues/542)) ([0c5796e](https://github.com/ThomasCrouzet/deckmark/commit/0c5796e9db86ca359c3bd019e5f470f6872c5bd5))
* **ai:** harden AI context, patch review and provider streaming ([#506](https://github.com/ThomasCrouzet/deckmark/issues/506)) ([badd086](https://github.com/ThomasCrouzet/deckmark/commit/badd086b8149855f072f49d171390adc9bd2e58d))
* **backup,history:** keep replaced version history with its recovery owner ([#505](https://github.com/ThomasCrouzet/deckmark/issues/505)) ([#535](https://github.com/ThomasCrouzet/deckmark/issues/535)) ([56c17a3](https://github.com/ThomasCrouzet/deckmark/commit/56c17a36e8642b4ae19445e68e7ab89edcf98788))
* **backup:** close backup and export integrity issues ([#501](https://github.com/ThomasCrouzet/deckmark/issues/501)) ([2157764](https://github.com/ThomasCrouzet/deckmark/commit/215776400a75cb0353dfdc84b466ec83032feea6))
* **binary-view:** refresh image and PDF viewers when same-ID data changes ([#539](https://github.com/ThomasCrouzet/deckmark/issues/539)) ([cc1f3a6](https://github.com/ThomasCrouzet/deckmark/commit/cc1f3a65c04213bdeecab90b68d51da661994fcc))
* **cli-mcp:** close search ordering and MCP filesystem security issues ([#525](https://github.com/ThomasCrouzet/deckmark/issues/525)) ([2d22be9](https://github.com/ThomasCrouzet/deckmark/commit/2d22be987c289ed0d90e89565154a67ceab71773))
* **cli-pack:** recover package promotion and verify checksums ([#523](https://github.com/ThomasCrouzet/deckmark/issues/523), [#526](https://github.com/ThomasCrouzet/deckmark/issues/526)) ([#543](https://github.com/ThomasCrouzet/deckmark/issues/543)) ([c9d1fc4](https://github.com/ThomasCrouzet/deckmark/commit/c9d1fc40a41340e6394a07f51e314913494790d5))
* **cli:** confine input reads, root scope and output writes ([#497](https://github.com/ThomasCrouzet/deckmark/issues/497), [#500](https://github.com/ThomasCrouzet/deckmark/issues/500), [#502](https://github.com/ThomasCrouzet/deckmark/issues/502)) ([#527](https://github.com/ThomasCrouzet/deckmark/issues/527)) ([103ca74](https://github.com/ThomasCrouzet/deckmark/commit/103ca7426e45e31a796282770010cf437a99bb32))
* **cli:** reject PDF inputs in text-only inspect and export ([#499](https://github.com/ThomasCrouzet/deckmark/issues/499)) ([#544](https://github.com/ThomasCrouzet/deckmark/issues/544)) ([babb966](https://github.com/ThomasCrouzet/deckmark/commit/babb9667bcfb39a767b83e8c8ec72658996d57ed))
* close linked-block project scope and optional preference issues ([#486](https://github.com/ThomasCrouzet/deckmark/issues/486), [#504](https://github.com/ThomasCrouzet/deckmark/issues/504)) ([#545](https://github.com/ThomasCrouzet/deckmark/issues/545)) ([7e4321a](https://github.com/ThomasCrouzet/deckmark/commit/7e4321a2761d6d59ee0c6e2d5b77f2b39a49f5fe))
* **desktop-backup:** bind snapshot lists and previews to their folder ([#516](https://github.com/ThomasCrouzet/deckmark/issues/516)) ([#546](https://github.com/ThomasCrouzet/deckmark/issues/546)) ([df15f52](https://github.com/ThomasCrouzet/deckmark/commit/df15f52b2994bf550904255af310e861e065fa8f))
* **disk-links:** fence link ownership and discard stale health results ([#549](https://github.com/ThomasCrouzet/deckmark/issues/549)) ([469013f](https://github.com/ThomasCrouzet/deckmark/commit/469013f03a13263693864c008630befee2985824))
* **disk-save:** report written-but-link-unsaved when revision metadata fails ([#397](https://github.com/ThomasCrouzet/deckmark/issues/397)) ([#540](https://github.com/ThomasCrouzet/deckmark/issues/540)) ([86894a7](https://github.com/ThomasCrouzet/deckmark/commit/86894a7fb50e457cf917b0df177b5eaa7c2920e5))
* **docs-site:** close SVG publication, path namespace, fragment and report issues ([#537](https://github.com/ThomasCrouzet/deckmark/issues/537)) ([6fdc74a](https://github.com/ThomasCrouzet/deckmark/commit/6fdc74a4cea0eea6e5d89a8946abe4e95c5048dc))
* **frontmatter,collections:** close frontmatter-2 campaign issues ([#541](https://github.com/ThomasCrouzet/deckmark/issues/541)) ([3d50d8a](https://github.com/ThomasCrouzet/deckmark/commit/3d50d8a84939caf1a4a34314f5df00c10356d770))
* **frontmatter:** preserve YAML types and bound collection views ([#511](https://github.com/ThomasCrouzet/deckmark/issues/511)) ([48f2612](https://github.com/ThomasCrouzet/deckmark/commit/48f2612c4f85ae5f55c7ba7c84e4eada177d57ae))
* **json-tools:** close replacement and JSON analysis issues ([#512](https://github.com/ThomasCrouzet/deckmark/issues/512)) ([eda7dea](https://github.com/ThomasCrouzet/deckmark/commit/eda7dea02abbd232e9e679dc905ad1c8e49534e1))
* **links:** harden linked blocks and wiki link scanning ([#510](https://github.com/ThomasCrouzet/deckmark/issues/510)) ([31ac96c](https://github.com/ThomasCrouzet/deckmark/commit/31ac96c782a7ea721bf019d9855707bca272710f))
* **media-import:** keep encoded filename characters when matching selected images ([#495](https://github.com/ThomasCrouzet/deckmark/issues/495)) ([#538](https://github.com/ThomasCrouzet/deckmark/issues/538)) ([927ab59](https://github.com/ThomasCrouzet/deckmark/commit/927ab5963117d9c96a1a38acde6b25016c5c798b))
* **native-desktop:** close project refresh, rename recovery, capture, Git, backup and archive issues ([#531](https://github.com/ThomasCrouzet/deckmark/issues/531)) ([61c2de0](https://github.com/ThomasCrouzet/deckmark/commit/61c2de0ed7b1bc5f6022c90d8816444d354f4440))
* **native:** close project capacity, native refresh and Git commit fences ([#382](https://github.com/ThomasCrouzet/deckmark/issues/382), [#493](https://github.com/ThomasCrouzet/deckmark/issues/493), [#515](https://github.com/ThomasCrouzet/deckmark/issues/515)) ([#548](https://github.com/ThomasCrouzet/deckmark/issues/548)) ([f6e5bd8](https://github.com/ThomasCrouzet/deckmark/commit/f6e5bd8ce79fc9a95449c18e7a3a892782e59305))
* **panels:** close diagnostics aggregation and export profile import issues ([#530](https://github.com/ThomasCrouzet/deckmark/issues/530)) ([04c6628](https://github.com/ThomasCrouzet/deckmark/commit/04c6628a5a3a360887dafc0da9f91b733b6999ff))
* **projects:** close import, transfer, save and durability issues ([#507](https://github.com/ThomasCrouzet/deckmark/issues/507)) ([1ee7f30](https://github.com/ThomasCrouzet/deckmark/commit/1ee7f30f52c3c2538e42aeaae4943a2d521744c0))
* **semantic-search:** close stale query and scoped clear issues ([#532](https://github.com/ThomasCrouzet/deckmark/issues/532)) ([e61f588](https://github.com/ThomasCrouzet/deckmark/commit/e61f5885f5e5eec6eb98557b13a87683722bca71))
* **trash,comments:** preserve binary revisions and purge orphaned comments ([#529](https://github.com/ThomasCrouzet/deckmark/issues/529)) ([1fd2729](https://github.com/ThomasCrouzet/deckmark/commit/1fd27294e8b7307dc6cd144130ec707befbf93ae))
* **workspaces:** fence concurrent rename and update writes ([#494](https://github.com/ThomasCrouzet/deckmark/issues/494)) ([#536](https://github.com/ThomasCrouzet/deckmark/issues/536)) ([d3589e6](https://github.com/ThomasCrouzet/deckmark/commit/d3589e67bc8b7e74e4ff229e456ba850160411f4))


### Performance Improvements

* close semantic search, presentation and project media cache issues ([#358](https://github.com/ThomasCrouzet/deckmark/issues/358), [#384](https://github.com/ThomasCrouzet/deckmark/issues/384), [#389](https://github.com/ThomasCrouzet/deckmark/issues/389)) ([#547](https://github.com/ThomasCrouzet/deckmark/issues/547)) ([cf46c39](https://github.com/ThomasCrouzet/deckmark/commit/cf46c39c70a1c81a899ede703e79f62113543514))
* **editor:** close large-note editing, media, comments and preview issues ([#508](https://github.com/ThomasCrouzet/deckmark/issues/508)) ([de67ee2](https://github.com/ThomasCrouzet/deckmark/commit/de67ee27339109b89cbb30abcaaabbd26b305ccd))
* **render,presentation:** close Mermaid, presentation and stress issues ([#533](https://github.com/ThomasCrouzet/deckmark/issues/533)) ([69e921d](https://github.com/ThomasCrouzet/deckmark/commit/69e921d600356fd1c61a52ca34da8d9b5dd77dec))
* **ui:** bound project trees, share navigation revisions and revision project media ([#522](https://github.com/ThomasCrouzet/deckmark/issues/522)) ([564b45d](https://github.com/ThomasCrouzet/deckmark/commit/564b45d13c753b6b46cae3fe6b0a2c19b18d3878))

## [2.5.1](https://github.com/ThomasCrouzet/deckmark/compare/v2.5.0...v2.5.1) (2026-11-09)


### Bug Fixes

* **annotations:** keep the ink viewport fixed during native scroll ([#333](https://github.com/ThomasCrouzet/deckmark/issues/333)) ([ffd489f](https://github.com/ThomasCrouzet/deckmark/commit/ffd489f1fe5192d1a0fcee0df005cd500ed99cd9))
* fence deferred hydration and bound local MCP work ([#420](https://github.com/ThomasCrouzet/deckmark/issues/420), [#421](https://github.com/ThomasCrouzet/deckmark/issues/421)) ([#422](https://github.com/ThomasCrouzet/deckmark/issues/422)) ([578f0ea](https://github.com/ThomasCrouzet/deckmark/commit/578f0eadc0e7599dae51f2f310a1242f514e30ba))
* make projection backfill revision-safe and bound command lists ([#413](https://github.com/ThomasCrouzet/deckmark/issues/413)) ([0cb455e](https://github.com/ThomasCrouzet/deckmark/commit/0cb455e3560866f2286ed0043b68052962fd6d58))
* **native-projects:** journal project renames and recover on reconnect ([#379](https://github.com/ThomasCrouzet/deckmark/issues/379)) ([#427](https://github.com/ThomasCrouzet/deckmark/issues/427)) ([5978dc6](https://github.com/ThomasCrouzet/deckmark/commit/5978dc697c2d438e7c6f2acdd1712a358667e9b8))
* remediate open security, correctness and large-document issues ([#401](https://github.com/ThomasCrouzet/deckmark/issues/401)) ([a192726](https://github.com/ThomasCrouzet/deckmark/commit/a192726509fe671da6d657fd0e990c872335e1f4))


### Performance Improvements

* address selection, disk-link and replace hot paths ([#402](https://github.com/ThomasCrouzet/deckmark/issues/402)) ([ca0d4e8](https://github.com/ThomasCrouzet/deckmark/commit/ca0d4e864d9f466c11ef7ac6507ad1d54f8ff1ba))
* **annotations:** bound ink rendering to the viewport ([#331](https://github.com/ThomasCrouzet/deckmark/issues/331)) ([f176e21](https://github.com/ThomasCrouzet/deckmark/commit/f176e219b3848fce9eb5e9e68bc2b561f847a1a6))
* bound print, workspace, JSON, asset, template, AI, CLI, snippet and presentation work ([#423](https://github.com/ThomasCrouzet/deckmark/issues/423)) ([2a4f9e4](https://github.com/ThomasCrouzet/deckmark/commit/2a4f9e4e4ca60fab41d93fddb851845fb194717a))
* bound trash, workspace, sidebar, print and media work ([#403](https://github.com/ThomasCrouzet/deckmark/issues/403)) ([b4ff766](https://github.com/ThomasCrouzet/deckmark/commit/b4ff7665767fcbe1584d2e4c701a7d53545d9ea9))
* **comments:** page the comment list instead of mounting every row ([#385](https://github.com/ThomasCrouzet/deckmark/issues/385)) ([#426](https://github.com/ThomasCrouzet/deckmark/issues/426)) ([cad2b40](https://github.com/ThomasCrouzet/deckmark/commit/cad2b40ca24e1b084b1df7b9d7d0214682f3ebd4))
* **core:** connect revisioned Source and Code edits ([#335](https://github.com/ThomasCrouzet/deckmark/issues/335)) ([6c95b10](https://github.com/ThomasCrouzet/deckmark/commit/6c95b10320f22e67b03dc7be5be1d3e0b74d9b38))
* **editor:** reduce input latency in large rendered notes ([#430](https://github.com/ThomasCrouzet/deckmark/issues/430)) ([8607b15](https://github.com/ThomasCrouzet/deckmark/commit/8607b156fdbf2675ac5e659b23de60b1f586035a))
* finish large-document metadata, storage and stress work ([#344](https://github.com/ThomasCrouzet/deckmark/issues/344)) ([30a6926](https://github.com/ThomasCrouzet/deckmark/commit/30a692690613bca4b888f43ed9b2b82bf6189420))
* integrate remaining large-document optimizations ([#343](https://github.com/ThomasCrouzet/deckmark/issues/343)) ([934cbac](https://github.com/ThomasCrouzet/deckmark/commit/934cbac302112cd129bc865a52a113e1b0af21a6))
* **mermaid:** publish non-diagram HTML before preview renders finish ([#363](https://github.com/ThomasCrouzet/deckmark/issues/363)) ([#429](https://github.com/ThomasCrouzet/deckmark/issues/429)) ([c2f5f29](https://github.com/ThomasCrouzet/deckmark/commit/c2f5f297fd3251eb093548aee4d08d530574615a))
* move versioned JSON diagnostics to worker ([#332](https://github.com/ThomasCrouzet/deckmark/issues/332)) ([11f9267](https://github.com/ThomasCrouzet/deckmark/commit/11f9267fb1f49d212fd500298d3d1dfa803da18a))
* **native-projects:** skip unchanged refreshes with a metadata manifest ([#351](https://github.com/ThomasCrouzet/deckmark/issues/351)) ([#428](https://github.com/ThomasCrouzet/deckmark/issues/428)) ([075c435](https://github.com/ThomasCrouzet/deckmark/commit/075c4351151402a063b7c108141d76be2ed8b2b8))
* **presentation:** cache snap geometry during gestures ([#334](https://github.com/ThomasCrouzet/deckmark/issues/334)) ([c04d4e0](https://github.com/ThomasCrouzet/deckmark/commit/c04d4e0c710cb321d793791d32747a8c4f6f5e70))
* **presentation:** coalesce text and notes deck snapshots ([#336](https://github.com/ThomasCrouzet/deckmark/issues/336)) ([5e87960](https://github.com/ThomasCrouzet/deckmark/commit/5e879605d83930b23bd22f39e073cf224948e0b2))
* **presentation:** snapshot only selected gesture elements ([#415](https://github.com/ThomasCrouzet/deckmark/issues/415)) ([#425](https://github.com/ThomasCrouzet/deckmark/issues/425)) ([601a946](https://github.com/ThomasCrouzet/deckmark/commit/601a946d583f856583f0333c43c53b02d71de513))
* **presentation:** window large filmstrips ([#416](https://github.com/ThomasCrouzet/deckmark/issues/416)) ([#424](https://github.com/ThomasCrouzet/deckmark/issues/424)) ([93c2f6b](https://github.com/ThomasCrouzet/deckmark/commit/93c2f6b8edc49796decd57b0b1d12c482811a36e))
* **projects:** index wiki candidates and bound project backlinks ([#338](https://github.com/ThomasCrouzet/deckmark/issues/338)) ([2ef0fc9](https://github.com/ThomasCrouzet/deckmark/commit/2ef0fc9b51e81d37b3f73ea8cfc02cf5b946d413))
* **source:** coalesce typewriter caret centering ([#329](https://github.com/ThomasCrouzet/deckmark/issues/329)) ([dc76ebe](https://github.com/ThomasCrouzet/deckmark/commit/dc76ebe87a52eb2f4decfcfebfa4a307dec52f9e)), closes [#328](https://github.com/ThomasCrouzet/deckmark/issues/328)
* **stats:** compute large selection statistics in the stats worker ([#404](https://github.com/ThomasCrouzet/deckmark/issues/404)) ([2006bb1](https://github.com/ThomasCrouzet/deckmark/commit/2006bb19c5451509ebb288c4ff060b37836f4852))
* **workspaces:** restore tabs from metadata and hydrate only the active document ([#405](https://github.com/ThomasCrouzet/deckmark/issues/405)) ([b8cfbf1](https://github.com/ThomasCrouzet/deckmark/commit/b8cfbf1d2d616a04ca87db6be989e2c74b5991f5))

## [2.5.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.4.0...v2.5.0) (2026-11-07)


### Features

* **cli:** package the installed CLI and MCP with a bundled runtime ([#298](https://github.com/ThomasCrouzet/deckmark/issues/298)) ([98547b4](https://github.com/ThomasCrouzet/deckmark/commit/98547b49e09b70367915a142f2624809935519c2))
* **creation:** create code and JSON files from New File ([#276](https://github.com/ThomasCrouzet/deckmark/issues/276)) ([c4a755d](https://github.com/ThomasCrouzet/deckmark/commit/c4a755d33a1f5fcba5554ff85d0285cafbfab28e))
* **diagnostics:** add opt-in local reports with secret-safe events ([#281](https://github.com/ThomasCrouzet/deckmark/issues/281)) ([1d9c547](https://github.com/ThomasCrouzet/deckmark/commit/1d9c5478e92550496332171077e6cbb7fc9239d4))


### Bug Fixes

* **bench:** enforce complete and fail-closed performance evidence ([#274](https://github.com/ThomasCrouzet/deckmark/issues/274)) ([1e0e825](https://github.com/ThomasCrouzet/deckmark/commit/1e0e825f83e2d19e7bb2bbd5e4f2a90680bd7c65))
* **bench:** fail on missing samples and widen noisy metrics ([#294](https://github.com/ThomasCrouzet/deckmark/issues/294)) ([3759872](https://github.com/ThomasCrouzet/deckmark/commit/3759872cd37beaf987c67958407b9fbd3aa49d45))
* **bench:** reject incomplete and truncated benchmark evidence ([#297](https://github.com/ThomasCrouzet/deckmark/issues/297)) ([5430245](https://github.com/ThomasCrouzet/deckmark/commit/5430245b23c14de1bbcbd2ea6480123b20496fff))
* **ci:** allow slow apt mirrors to finish the browser install ([#290](https://github.com/ThomasCrouzet/deckmark/issues/290)) ([32aa6b5](https://github.com/ThomasCrouzet/deckmark/commit/32aa6b54e95612bf1358e8624d4854e0173bfbd2))
* **cli:** wait for package runtime images before test cleanup ([#301](https://github.com/ThomasCrouzet/deckmark/issues/301)) ([7620da0](https://github.com/ThomasCrouzet/deckmark/commit/7620da0da86871bbd295f5ea7ecd6c05aaa79c7c))
* **code:** use accurate C#, PowerShell and JSONC language handling ([#275](https://github.com/ThomasCrouzet/deckmark/issues/275)) ([2557ec2](https://github.com/ThomasCrouzet/deckmark/commit/2557ec2157ea522e8981f4e56e9c6b06b3e32cae))
* **first-run:** add storage and offline setup retries with honest status ([#280](https://github.com/ThomasCrouzet/deckmark/issues/280)) ([617b365](https://github.com/ThomasCrouzet/deckmark/commit/617b36560339664fc99cefda0dfc4cb7da1b8e2b))
* preserve Cloudflare response integrity ([#265](https://github.com/ThomasCrouzet/deckmark/issues/265)) ([746afc6](https://github.com/ThomasCrouzet/deckmark/commit/746afc63db16ecb021dafcb2c3cc72a2f438f34d))
* restore verified Cloudflare mirror publishing ([#257](https://github.com/ThomasCrouzet/deckmark/issues/257)) ([49eb29d](https://github.com/ThomasCrouzet/deckmark/commit/49eb29ddeba4f2fad4d842608165003de79dc1fb))
* reuse HTML export assets and keep CI reports local ([#299](https://github.com/ThomasCrouzet/deckmark/issues/299)) ([61b5a36](https://github.com/ThomasCrouzet/deckmark/commit/61b5a36c2d23af6f56328cd2cf5e8e5d396060e6))


### Performance Improvements

* **editor:** index project links once for backlink resolution ([#278](https://github.com/ThomasCrouzet/deckmark/issues/278)) ([c945546](https://github.com/ThomasCrouzet/deckmark/commit/c945546e461d7bf39ebeb096cd1cc98bc5e6227a))
* **editor:** remove full-document work from ordinary input ([#303](https://github.com/ThomasCrouzet/deckmark/issues/303)) ([1fedfd8](https://github.com/ThomasCrouzet/deckmark/commit/1fedfd8ed2480fa9a526e22ae5c63bd379b382af))

## [2.4.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.3.0...v2.4.0) (2026-11-04)


### Features

* add reading focus, theme, home, selection and scroll controls ([1276c26](https://github.com/ThomasCrouzet/deckmark/commit/1276c2621c9923061c20132c738541ed2df8e958))
* **ai:** add optional providers, context review, patches and ink annotations ([8c60007](https://github.com/ThomasCrouzet/deckmark/commit/8c60007eb2598ea7cb4423311595b2263a260aaa))
* **ai:** use the native boundary in the desktop edition ([168c7d3](https://github.com/ThomasCrouzet/deckmark/commit/168c7d398b9c789ba8b02efcda1e314408e96b2d))
* **cli:** add local command-line interface ([df9e79a](https://github.com/ThomasCrouzet/deckmark/commit/df9e79ad54af80a1667aa6826af4766d4cc146f9))
* **code:** add a lightweight multilingual code editor ([4ca14ef](https://github.com/ThomasCrouzet/deckmark/commit/4ca14efb44635e6d0ad7bba77bc7bb5208e14b68))
* **content:** add linked reusable content blocks ([fa27f7e](https://github.com/ThomasCrouzet/deckmark/commit/fa27f7e428e21a6bf79940aeae97448f3c0dcc14))
* **desktop:** add an opt-in local MCP server ([b74372e](https://github.com/ThomasCrouzet/deckmark/commit/b74372e0135e460a93b8bdd131e762219008775a))
* **desktop:** add an optional global quick capture window ([2e6ecaa](https://github.com/ThomasCrouzet/deckmark/commit/2e6ecaa0a12b8d742b85ecc61efa6ddf9c5e655b)), closes [#234](https://github.com/ThomasCrouzet/deckmark/issues/234)
* **desktop:** add lightweight Git status and commits ([8f0e7de](https://github.com/ThomasCrouzet/deckmark/commit/8f0e7def07a3f1b78bdb69418e4a53589b806421))
* **desktop:** add local backup snapshots with retention ([6a00c7c](https://github.com/ThomasCrouzet/deckmark/commit/6a00c7c05d58a1c1be30fae03bad6f3415f96b2e))
* **docs:** add offline documentation quality check ([77b742a](https://github.com/ThomasCrouzet/deckmark/commit/77b742ad2b5c1aeb59785cf7e84b58ec01457ac1))
* **export:** add reusable HTML and PDF profiles ([9eea195](https://github.com/ThomasCrouzet/deckmark/commit/9eea195f97db7b09dbdecf7f46aa772a92d7a62d))
* **export:** publish projects as offline documentation sites ([134a012](https://github.com/ThomasCrouzet/deckmark/commit/134a012834d5a02347ee11bd98b7e9920d4e7ffd))
* **files:** add typed code and image documents ([4e30433](https://github.com/ThomasCrouzet/deckmark/commit/4e30433f5d81b2163763bb8f901406b31a267174))
* **files:** separate save, Save As, and copy actions ([6345055](https://github.com/ThomasCrouzet/deckmark/commit/6345055d195bbd6949e8676331ee288a51e25a01))
* **files:** show storage origin and sync state ([24aa42e](https://github.com/ThomasCrouzet/deckmark/commit/24aa42e1d1ff6ffdc2b9dce186c237eafc96c194))
* **import:** normalize Obsidian and Notion project imports ([11b2f43](https://github.com/ThomasCrouzet/deckmark/commit/11b2f43d4c43e2f8feab02ee0aadec997de6aa04))
* **json:** validate, format and minify JSON losslessly ([9a87358](https://github.com/ThomasCrouzet/deckmark/commit/9a8735871edf1d0d667b74df1b4958b7cec52391))
* **metadata:** add lazy table and board views ([5ed4c99](https://github.com/ThomasCrouzet/deckmark/commit/5ed4c99f7780938a0d67e29c2905d1d5ca8f9177))
* **metadata:** add YAML property editor and editorial comments ([1e605c7](https://github.com/ThomasCrouzet/deckmark/commit/1e605c7f88e39b03ec3e77bbec8d7eb970c6ea46))
* **native:** add the credential vault and AI request boundary ([29c0aae](https://github.com/ThomasCrouzet/deckmark/commit/29c0aaee3888654cabed4125716e218173da41d6))
* **projects:** add a persistent explorer and safe project drops ([b3f0e88](https://github.com/ThomasCrouzet/deckmark/commit/b3f0e88bb598591e78e9449212d73ec9507a5c3a)), closes [#211](https://github.com/ThomasCrouzet/deckmark/issues/211) [#212](https://github.com/ThomasCrouzet/deckmark/issues/212)
* **projects:** scale project limits and add a local search index ([36370f2](https://github.com/ThomasCrouzet/deckmark/commit/36370f2cb0b23f9c2e928284fa2fba9784865ac1))
* **search:** add selectable local search models and scale checks ([b7bf3d6](https://github.com/ThomasCrouzet/deckmark/commit/b7bf3d630a8aca4fe74602ebb4be9362e54b1f62))
* **settings:** add desktop backup schedule and restore ([33201b0](https://github.com/ThomasCrouzet/deckmark/commit/33201b057551dad3dd21be8adb519f1848d2b78d))
* **snippets:** add searchable snippet library ([34cda10](https://github.com/ThomasCrouzet/deckmark/commit/34cda1076e512da08129c997d7d432b05e7c06c0))
* **templates:** add typed starters and New File template choice ([d50adbb](https://github.com/ThomasCrouzet/deckmark/commit/d50adbb9fe18c76680fc6cb31ed21ba62bd9e60a))
* **viewer:** add a lazy local PDF document viewer ([3a167c8](https://github.com/ThomasCrouzet/deckmark/commit/3a167c8b9cd93b9e4fb40d7e59df0e5e77f75816))


### Bug Fixes

* **ai:** fail closed when the native vault is absent ([cec2e40](https://github.com/ThomasCrouzet/deckmark/commit/cec2e4097c021ff1c49dfcaa989e1c7a717d0f85))
* **ai:** keep the vault id parser compatible with older WebViews ([c3bd525](https://github.com/ThomasCrouzet/deckmark/commit/c3bd5258d4152111017d0cfc817365f660168796))
* **benchmark:** batch native seeding and wait for idle project panels ([d80b650](https://github.com/ThomasCrouzet/deckmark/commit/d80b6508467118a5a6f4d09a82cd3d39c8092faa))
* compact toolbars, preserve focus, and refresh release media ([#256](https://github.com/ThomasCrouzet/deckmark/issues/256)) ([094c8c6](https://github.com/ThomasCrouzet/deckmark/commit/094c8c6d4fb0cf4279b01c93544973005dd8ae2f))
* complete project review and release hardening ([#255](https://github.com/ThomasCrouzet/deckmark/issues/255)) ([3411882](https://github.com/ThomasCrouzet/deckmark/commit/341188234ed94a2d5ba4975d30b2da909560b0bc))
* defer annotation canvases and retain failure evidence ([be526fd](https://github.com/ThomasCrouzet/deckmark/commit/be526fde57d0758f682de8e146df7d31b5686a94))
* **editor:** open new notes in Edit with a ready caret ([c92dacc](https://github.com/ThomasCrouzet/deckmark/commit/c92dacc21937ee63d23e6b5cfa4703efcb58109f))
* **git:** allow unused filters without executing conversions ([a965cc7](https://github.com/ThomasCrouzet/deckmark/commit/a965cc7c32a8ddd17d74c5a00faf8cc3d74da6e9))
* keep document and presentation toolbars compact ([817945b](https://github.com/ThomasCrouzet/deckmark/commit/817945bcbc6052b0fb7636b41bccb3f6b98416bd))
* keep empty paragraphs as Markdown blank lines ([54844d7](https://github.com/ThomasCrouzet/deckmark/commit/54844d7953fc6a91c9553f37c256f9e10a8c85b5))
* keep slide controls visible at extreme browser zoom ([c389fae](https://github.com/ThomasCrouzet/deckmark/commit/c389faef9250ad01aae8e7c49647638be6a9f1ec))
* keep toolbar controls stable during offline setup ([7a45669](https://github.com/ThomasCrouzet/deckmark/commit/7a4566999a1b2c45e83ba9a25b6654cff55772b8))
* **native:** align the native smoke with the current shortcuts and editor ([ff84860](https://github.com/ThomasCrouzet/deckmark/commit/ff84860753b4aa5d49e152d54eb9931057e0aba1))
* **presentation:** reserve space for wrapped toolbars on narrow layouts ([d01b335](https://github.com/ThomasCrouzet/deckmark/commit/d01b3351045e27d45170e3432a5baa1b91542184))
* preserve binary files and synchronize changes across windows ([207065c](https://github.com/ThomasCrouzet/deckmark/commit/207065c7a6a6770d0a70b6f8bcf49d393cb0e7ef))
* preserve palette input and refresh release media ([0387c96](https://github.com/ThomasCrouzet/deckmark/commit/0387c96768e18934500fcfb8244d201075bd0abf))
* preserve paragraph spacing during visual edits ([a3113b3](https://github.com/ThomasCrouzet/deckmark/commit/a3113b38e273fd84253cd7cb12a0b126be96510c))
* **security:** bind native access to approved endpoints and roots ([742bd43](https://github.com/ThomasCrouzet/deckmark/commit/742bd4323fa82b57d523b7018e24122e21bf88d8))
* **ui:** keep presentation notes and drop overlays stable on narrow viewports ([4feac1a](https://github.com/ThomasCrouzet/deckmark/commit/4feac1aa28cfc658b0535baef34771e8920af9e3))
* **ui:** keep the layout usable at 200 percent browser zoom ([5cbdcd3](https://github.com/ThomasCrouzet/deckmark/commit/5cbdcd397ddd854ff23738c4dbb0881ba5239ccb))
* **ui:** stop toasts from blocking dialogs and bound project export ([f0db2c5](https://github.com/ThomasCrouzet/deckmark/commit/f0db2c52c21b97d50f40aaae8b193e878cc38782))
* use visible PDF commands in native checks ([3ad63c1](https://github.com/ThomasCrouzet/deckmark/commit/3ad63c1528e6067696fc9851e3973baf90823f18))

## [2.3.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.2.2...v2.3.0) (2026-11-02)


### Features

* add separate presentation files and improve local workflows ([#192](https://github.com/ThomasCrouzet/deckmark/issues/192)) ([f0e89ad](https://github.com/ThomasCrouzet/deckmark/commit/f0e89adb9a7e2c706d5aa6f5b83de894a3c48b6c))

## [2.2.2](https://github.com/ThomasCrouzet/deckmark/compare/v2.2.1...v2.2.2) (2026-11-02)


### Bug Fixes

* **ci:** match the desktop validation gate to the platform matrix ([#187](https://github.com/ThomasCrouzet/deckmark/issues/187)) ([44397ac](https://github.com/ThomasCrouzet/deckmark/commit/44397ac57e59f8f133e6d323f2e83a03a2aca741))

## [2.2.1](https://github.com/ThomasCrouzet/deckmark/compare/v2.2.0...v2.2.1) (2026-11-01)


### Bug Fixes

* **deps:** force the patched minimatch and glob versions ([#184](https://github.com/ThomasCrouzet/deckmark/issues/184)) ([1bcd4fe](https://github.com/ThomasCrouzet/deckmark/commit/1bcd4fe18a0fb3e3cbdf46204ec42df4b7cc0589))
* **site:** use the official deckmark.dev address ([#185](https://github.com/ThomasCrouzet/deckmark/issues/185)) ([25672d2](https://github.com/ThomasCrouzet/deckmark/commit/25672d2b8d531e96993e21183f7be9e3105a0480))

## [2.2.0](https://github.com/ThomasCrouzet/deckmark/compare/v2.1.0...v2.2.0) (2026-11-01)


### Features

* apply the DeckMark Relay identity and refresh the README ([#176](https://github.com/ThomasCrouzet/deckmark/issues/176)) ([4edc12f](https://github.com/ThomasCrouzet/deckmark/commit/4edc12f4571e0bb4a0b1c2c24e355338eb88ee45))
* keep source bytes through visual edits ([#181](https://github.com/ThomasCrouzet/deckmark/issues/181)) ([3399808](https://github.com/ThomasCrouzet/deckmark/commit/3399808b424eaf9a8209678552c23b651029b705))

## [2.1.0](https://github.com/ThomasCrouzet/mdsh/compare/v2.0.4...v2.1.0) (2026-10-31)


### Features

* add offline Markdown presentation editor ([#172](https://github.com/ThomasCrouzet/mdsh/issues/172)) ([da97e8d](https://github.com/ThomasCrouzet/mdsh/commit/da97e8dc558630e7b3805ddf73a429757bf07d14))

## [2.0.4](https://github.com/ThomasCrouzet/mdsh/compare/v2.0.3...v2.0.4) (2026-10-29)


### Bug Fixes

* **ci:** stabilize the draft save check and the Windows source step ([#170](https://github.com/ThomasCrouzet/mdsh/issues/170)) ([de38eee](https://github.com/ThomasCrouzet/mdsh/commit/de38eeed3cd60bbaee629f03aa8e45742ddf3e65))

## [2.0.3](https://github.com/ThomasCrouzet/mdsh/compare/v2.0.2...v2.0.3) (2026-10-29)


### Bug Fixes

* **deps:** migrate to SvelteKit 3 ([#166](https://github.com/ThomasCrouzet/mdsh/issues/166)) ([2fc5ff6](https://github.com/ThomasCrouzet/mdsh/commit/2fc5ff655be73a8dd9418945247c1db671c87059))
* single-click outline navigation and Tab indentation ([#169](https://github.com/ThomasCrouzet/mdsh/issues/169)) ([8bd117d](https://github.com/ThomasCrouzet/mdsh/commit/8bd117daf79d14d0844ea03a06408129c388ce65))

## [2.0.2](https://github.com/ThomasCrouzet/mdsh/compare/v2.0.1...v2.0.2) (2026-10-26)


### Bug Fixes

* **ci:** preserve desktop source validation ([5aa571e](https://github.com/ThomasCrouzet/mdsh/commit/5aa571e59b06406fcb4e4cc69362a8cdfd69d35f))
* patch vulnerable test and serialization dependencies ([#161](https://github.com/ThomasCrouzet/mdsh/issues/161)) ([a53d21d](https://github.com/ThomasCrouzet/mdsh/commit/a53d21d6bfa6aea8f99c6fd0a66038c32ff6cf6c))
* update DOMPurify security patch ([4a12a7b](https://github.com/ThomasCrouzet/mdsh/commit/4a12a7b576be138f8dac78df97cdb6c1fd7bd02b))

## [2.0.1](https://github.com/ThomasCrouzet/mdsh/compare/v2.0.0...v2.0.1) (2026-10-10)


### Bug Fixes

* **ui:** correct saved status and stabilize search controls ([6e3a88b](https://github.com/ThomasCrouzet/mdsh/commit/6e3a88b9b9e6f43a43f32965e47501425ab81c1c))

## [2.0.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.9.0...v2.0.0) (2026-10-10)


### ⚠ BREAKING CHANGES

* Backups now use schema 2. Version 1.9 cannot restore schema 2. Version 2.0 still restores schema 1.

### Features

* add portable projects and review workflows ([86698e7](https://github.com/ThomasCrouzet/mdsh/commit/86698e7f4f8d736ec0641a507c8959d1211f65e3)), closes [#134](https://github.com/ThomasCrouzet/mdsh/issues/134)

## [1.9.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.8.1...v1.9.0) (2026-10-09)


### Features

* improve editing tools and update dependencies ([2eed37f](https://github.com/ThomasCrouzet/mdsh/commit/2eed37f48c912b2cf889eb9939886235a39aa31b))


### Bug Fixes

* enforce durable saves and cancellable exports ([edf9e0f](https://github.com/ThomasCrouzet/mdsh/commit/edf9e0f5d480ede0385f65704ac1191222c55a94))
* keep toolbar controls stable during offline setup ([811b65c](https://github.com/ThomasCrouzet/mdsh/commit/811b65c2af4b649b8c51b15fa322463a98f2e419))
* update vulnerable browser dependencies ([7229542](https://github.com/ThomasCrouzet/mdsh/commit/72295427362b07dcb6ba36b3c9b4d80a6faf419d))

## [1.8.1](https://github.com/ThomasCrouzet/mdsh/compare/v1.8.0...v1.8.1) (2026-09-25)


### Bug Fixes

* repair PDF export and editor workflows ([b49a577](https://github.com/ThomasCrouzet/mdsh/commit/b49a5778d3178af6304e3917e2aaeba619cff955))
* respect browser keyboard platforms ([9f682b5](https://github.com/ThomasCrouzet/mdsh/commit/9f682b58789e34eb5062a465dd79a14c7bd2c171))
* restore PDF export and editor consistency ([8c0090a](https://github.com/ThomasCrouzet/mdsh/commit/8c0090addc97f93fad06d5d7deefba6967c1fafb))

## [1.8.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.7.0...v1.8.0) (2026-09-24)


### Features

* add bulk document actions and refresh the mdsh identity ([57cc500](https://github.com/ThomasCrouzet/mdsh/commit/57cc5004d19cf2a01289a4a2d3d665fe8b55200d))
* add bulk document actions and refresh the mdsh identity ([eaafe7a](https://github.com/ThomasCrouzet/mdsh/commit/eaafe7a2335050b8709a8e2a203f8a3e47a95131))

## [1.7.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.6.0...v1.7.0) (2026-09-22)


### Features

* keep library links and improve writing tools ([19db926](https://github.com/ThomasCrouzet/mdsh/commit/19db92634b15d7965b771fb0731dd2ed0702f3a8))
* keep library links and improve writing tools ([d7e2bbe](https://github.com/ThomasCrouzet/mdsh/commit/d7e2bbe69e02a16018ad1cb851a72635ea4029b9))

## [1.6.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.5.4...v1.6.0) (2026-09-22)


### Features

* keep disk links and add workspace file navigation ([73cc9a9](https://github.com/ThomasCrouzet/mdsh/commit/73cc9a9eadc2f688e1b06d666ed62735afcd4ddc))
* restore disk access and add workspace navigation ([43e3ded](https://github.com/ThomasCrouzet/mdsh/commit/43e3ded218220da38ead4f38089fa06029c77000))

## [1.5.4](https://github.com/ThomasCrouzet/mdsh/compare/v1.5.3...v1.5.4) (2026-09-16)


### Bug Fixes

* **render:** keep the Mermaid 11 layout and look ([35b741b](https://github.com/ThomasCrouzet/mdsh/commit/35b741b6d5aad02e9319a6be59034e7ee0c921f9))

## [1.5.3](https://github.com/ThomasCrouzet/mdsh/compare/v1.5.2...v1.5.3) (2026-09-16)


### Bug Fixes

* update sharp to the patched version ([659117e](https://github.com/ThomasCrouzet/mdsh/commit/659117e885209ab5a7279274821b8ebbf2a92d4c))
* update sharp to the patched version ([7091a91](https://github.com/ThomasCrouzet/mdsh/commit/7091a9186faf0b8ddeea87bcec7ec259dcfbacf4))

## [1.5.2](https://github.com/ThomasCrouzet/mdsh/compare/v1.5.1...v1.5.2) (2026-09-08)


### Bug Fixes

* clear the old disk link before changing targets ([7612118](https://github.com/ThomasCrouzet/mdsh/commit/76121181028ec37ecda9d0093dd9f18280d1ff3e))
* flush editor content before saving to disk ([1a93f0c](https://github.com/ThomasCrouzet/mdsh/commit/1a93f0cdac4cf8dbc066673902e8ebadc8356ed4))
* keep benchmark errors out of HTTP responses ([d4e653c](https://github.com/ThomasCrouzet/mdsh/commit/d4e653c134d11f5fc7e4fb7324d0ec52f6889d44))
* protect draft state and disk saves ([2f64fd1](https://github.com/ThomasCrouzet/mdsh/commit/2f64fd117d173a33a4fabed6bf570873145f4e9e))
* protect draft state and disk saves ([335c106](https://github.com/ThomasCrouzet/mdsh/commit/335c106f7b7ef998eb9bbf57fba2b953b9cbcdee))
* sync disk names and reopen linked files ([#79](https://github.com/ThomasCrouzet/mdsh/issues/79)) ([7aec530](https://github.com/ThomasCrouzet/mdsh/commit/7aec5309e3821f6bdfee55e0691f5028fdfda7d7))
* sync disk names and restore safe reopen revisions ([32787a3](https://github.com/ThomasCrouzet/mdsh/commit/32787a3be1401ce503702f9dbf31d5e7e6b4dede))

## [1.5.1](https://github.com/ThomasCrouzet/mdsh/compare/v1.5.0...v1.5.1) (2026-09-06)


### Bug Fixes

* use English project text and social preview ([69b73f8](https://github.com/ThomasCrouzet/mdsh/commit/69b73f869dde6240f8ad65ddf6e228270284b7cd))
* use English text in the social preview image ([3f346bf](https://github.com/ThomasCrouzet/mdsh/commit/3f346bff7397f4435ab7afca18e0f13e6f676d73))

## [1.5.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.4.0...v1.5.0) (2026-09-03)


### Features

* fiabiliser les documents, les exports et les clients ([bb03f2f](https://github.com/ThomasCrouzet/mdsh/commit/bb03f2f2bb12ab68cce65175d9ef62476cdfd773))


### Bug Fixes

* **ci:** corriger le heredoc de publication desktop ([a835861](https://github.com/ThomasCrouzet/mdsh/commit/a8358619b40578966a9a8db1e2ada4b947df0442))
* **ci:** préserver les fins de ligne du patch glib sous Windows ([01119dd](https://github.com/ThomasCrouzet/mdsh/commit/01119dd640906e23e4e7b050a174fd4cb2706949))
* conserver les demandes de fermeture pendant le rechargement ([800e8ee](https://github.com/ThomasCrouzet/mdsh/commit/800e8eefe7a247f91e0a91081b6702ffdec6a4bc))
* **pdf:** conserver les polices et le centrage des images ([d2ab736](https://github.com/ThomasCrouzet/mdsh/commit/d2ab7360ceebf2939d95b042df13a3f9c6064b2e))
* **pdf:** éviter les césures ambiguës dans les références ([ee93463](https://github.com/ThomasCrouzet/mdsh/commit/ee9346367c7fcfdc0ccef551c69322bdbe8ca457))
* préserver les diagrammes et les écritures Windows ([76ad8b1](https://github.com/ThomasCrouzet/mdsh/commit/76ad8b1893fd23d45bd1cd9c84c72a5baaa7ebde))
* préserver les PDF et corriger les alertes de sécurité ([f24b6da](https://github.com/ThomasCrouzet/mdsh/commit/f24b6dac5e1645550216afdf68c8edad7f9c0c20))
* protéger le démarrage et fiabiliser les tests natifs ([c5c75d0](https://github.com/ThomasCrouzet/mdsh/commit/c5c75d07264dea285f155de64d7b7c5141c1407d))
* **security:** backporter le correctif glib VariantStrIter ([75995d7](https://github.com/ThomasCrouzet/mdsh/commit/75995d7aa57e62eac641651a5dc684814f111560))
* **security:** borner les échappements des images Markdown ([0188fa0](https://github.com/ThomasCrouzet/mdsh/commit/0188fa03da85ea162b55b041c500d4bda536c6e3))
* **security:** documenter le backport glib dans le SBOM Cargo ([2738455](https://github.com/ThomasCrouzet/mdsh/commit/273845599b670e99502a6b7c31b715c8d32647a1))
* **test:** attendre la disponibilité de la fenêtre native ([c898890](https://github.com/ThomasCrouzet/mdsh/commit/c898890c0087077ab393fdea6415fce91d33e888))
* **test:** synchroniser les commandes après un rechargement natif ([1ee717d](https://github.com/ThomasCrouzet/mdsh/commit/1ee717d845d1ab64878aed355eb0e7f5fe122afb))

## [1.4.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.3.1...v1.4.0) (2026-08-21)


### Features

* harden offline workflows and desktop file access ([36abdcd](https://github.com/ThomasCrouzet/mdsh/commit/36abdcdbedf15eb1d808357627758a83b0e2e3d5))


### Bug Fixes

* **ci:** use supported CodeQL mode for Rust ([ce0aafa](https://github.com/ThomasCrouzet/mdsh/commit/ce0aafa362a54a68c2ca36f198a93e12af30017c))

## [1.3.1](https://github.com/ThomasCrouzet/mdsh/compare/v1.3.0...v1.3.1) (2026-08-14)


### Bug Fixes

* **ci:** keep release-please notes when uploading desktop assets ([1b65aef](https://github.com/ThomasCrouzet/mdsh/commit/1b65aef8e8ee1e3e28289d815cfb8f55e7ba514c))
* **ci:** pass CHANGELOG body and release id to tauri-action ([9eaa0f5](https://github.com/ThomasCrouzet/mdsh/commit/9eaa0f51abdb373e7a621be20e4163f778ca1d44))
* **ci:** resolve desktop release notes outside the Windows matrix ([9429e2f](https://github.com/ThomasCrouzet/mdsh/commit/9429e2f88e5b0bb05c4ac0d38623ad3d7b0aa5c6))

## [1.3.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.2.3...v1.3.0) (2026-08-14)


### Features

* redesign workspace with BLACKSITE shell ([4d56996](https://github.com/ThomasCrouzet/mdsh/commit/4d56996b39c3a37b267034fcd919ec7e8afc8cc8))


### Bug Fixes

* **deps:** mettre à jour brace-expansion ([dcdfad1](https://github.com/ThomasCrouzet/mdsh/commit/dcdfad120fdbaadb8c5531d85ebf0b259fae7a76))
* **deps:** override postcss nanoid to 3.3.18 ([ebdb71d](https://github.com/ThomasCrouzet/mdsh/commit/ebdb71dbd16e855668bd0e4062eb6e2c119c5053))
* **i18n:** localize untitled filename fallbacks ([ce6b846](https://github.com/ThomasCrouzet/mdsh/commit/ce6b8460c26d85eacf9b58469e8aff3a21dc387e))
* **security:** share remote style url sanitizer with Mermaid preview ([cafb372](https://github.com/ThomasCrouzet/mdsh/commit/cafb3728c92b4ca17bd0fd8a93beb3665109c55d))

## [1.2.3](https://github.com/ThomasCrouzet/mdsh/compare/v1.2.2...v1.2.3) (2026-07-31)


### Bug Fixes

* **export:** corrige les checklists et permaliens HTML ([a74522e](https://github.com/ThomasCrouzet/mdsh/commit/a74522e5717d02a5d588eabb589fa5cb6169694c))

## [1.2.2](https://github.com/ThomasCrouzet/mdsh/compare/v1.2.1...v1.2.2) (2026-07-27)


### Bug Fixes

* **desktop:** corrige les lints clippy sur disk_grant ([abfab32](https://github.com/ThomasCrouzet/mdsh/commit/abfab32916f1ee714e93c34b29dc591fad93083b))
* fiabilise save-queue, trash undo et exports desktop ([7c41c87](https://github.com/ThomasCrouzet/mdsh/commit/7c41c87d4c09b9c52e8928441103e38b9e9b5e75))

## [1.2.1](https://github.com/ThomasCrouzet/mdsh/compare/v1.2.0...v1.2.1) (2026-07-26)


### Bug Fixes

* **ci:** déclenche les binaires depuis release-please ([#28](https://github.com/ThomasCrouzet/mdsh/issues/28)) ([de587d4](https://github.com/ThomasCrouzet/mdsh/commit/de587d442c5e106c4af5201b5d2348c750e8c244))
* **ci:** synchronise SvelteKit avant Playwright ([#30](https://github.com/ThomasCrouzet/mdsh/issues/30)) ([9647d2a](https://github.com/ThomasCrouzet/mdsh/commit/9647d2abd85530ea17d89c9ddda9c4531b11cb3d))
* **export:** synchronise les ressources KaTeX ([#32](https://github.com/ThomasCrouzet/mdsh/issues/32)) ([a15f78b](https://github.com/ThomasCrouzet/mdsh/commit/a15f78b70358ec189021a60cf613c29a2656da8d))

## [1.2.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.1.0...v1.2.0) (2026-07-26)


### Features

* **desktop:** ajoute les applications natives multiplateformes ([#19](https://github.com/ThomasCrouzet/mdsh/issues/19)) ([fe6acca](https://github.com/ThomasCrouzet/mdsh/commit/fe6accaffee477a44353be1403dd6c134b1cd590))


### Bug Fixes

* **ci:** move @vite-pwa/sveltekit to devDependencies and refresh lockfile ([0dbf395](https://github.com/ThomasCrouzet/mdsh/commit/0dbf3955927c76a106dcb1b2a98fcd884b42b7e1))
* follow UI theme for Mermaid and locale for export lang ([6cdbb11](https://github.com/ThomasCrouzet/mdsh/commit/6cdbb11dfb2fc9904b34cb4aa21db70b50491c03))

## [1.1.0](https://github.com/ThomasCrouzet/mdsh/compare/v1.0.0...v1.1.0) (2026-07-15)


### Features

* propose un rechargement explicite en cas de conflit multi-onglets ([512323c](https://github.com/ThomasCrouzet/mdsh/commit/512323c6f5eb7dc27407bc249f1438563d8966c9))


### Bug Fixes

* restreint le fast-path front-matter au YAML sur une seule ligne ([5e8bcb7](https://github.com/ThomasCrouzet/mdsh/commit/5e8bcb7ced501f0f6bb54cf0fcf77079b0a34fb8))
* **security:** retire wasm-unsafe-eval de la CSP ([5e793f6](https://github.com/ThomasCrouzet/mdsh/commit/5e793f625f87cdf2600800054aed7a77439db9eb))


### Performance Improvements

* ne resynchronise le corpus du worker de recherche que s'il a change ([342625d](https://github.com/ThomasCrouzet/mdsh/commit/342625d7e9ca25c75e7bbf196ecb7b23ffd8d6aa))

## [1.0.0] - 2026-07-10

### ⚠ BREAKING CHANGES

* aucun changement d'API (mdsh est une application, pas une bibliothèque) - ce jalon marque le seuil v1.0.0 : produit stable, CI verte, documentation consolidée.

### Features

* marque le lancement public v1.0.0

## [0.10.0] - 2026-07-10

### Features

* ajoute les screenshots au manifest PWA et repositionne ses métadonnées
* ajoute un document de démo opt-in sur l'écran Welcome
* ajoute une couche i18n bilingue (anglais par défaut + français)

## [0.9.0] - 2026-06-17

### Features

* implémente la roadmap d'améliorations (thème clair, sauvegarde, historique, graphe…)

### Bug Fixes

* **a11y:** focus modal, contraste des statuts, Échap sidebar
* **a11y:** rend les wiki-links activables au clavier en mode lecture
* **export:** assainit les noms de fichiers à l'export
* **persistence:** élimine les pertes de données silencieuses par race
* **pwa:** injecte le `<link rel="manifest">` dans le document
* **pwa:** rend le précache réellement offline-ready
* **render:** code-aware wiki-links/slides, math inline, export HTML autonome
* **security:** borne les itérations PBKDF2 au déchiffrement
* **security:** durcit PBKDF2 (600k) et signale la corruption partielle de sauvegarde
* **storage:** reorder honnête, snapshots transactionnels, sync inter-onglets testée
* **stores:** remonte les échecs d'écriture IDB des workspaces et templates
* **ui:** remonte les erreurs au lieu de les avaler

## [0.8.1] - 2026-05-28

### Bug Fixes

* **test:** supprime la race de mode source dans search-replace (e2e flaky)

## [0.8.0] - 2026-05-28

### Features

* **a11y:** retours visibles des exports et de l'enregistrement disque
* canal de notifications (toasts erreur/succès/info)

### Bug Fixes

* **deps:** bump marked/dompurify/mermaid + passage en pin ~
* **deps:** correction des vulnérabilités transitives (npm audit fix)
* **security:** forcer rel="noopener noreferrer" sur les liens externes
* **storage:** durcir la persistance IndexedDB (erreurs visibles, quota, anti-éviction)

## [0.7.0] - 2026-05-20

### Features

* drag & drop d'images locales (data URI inline, 100 % offline)

### Bug Fixes

* **ci:** mobile E2E project utilise Pixel 5 (Chromium) au lieu d'iPhone 13

### Performance Improvements

* SearchPanel via Web Worker + virtualisation Sidebar conditionnelle

## [0.6.0] - 2026-04-28

### Features

* **hardening:** Sprint 1 - XSS, CSP, a11y, trash persistence, refactors
* optimisations performance (Plan A) + a11y/UX (Plan B)
* **perf+ci:** Sprint 2 - lazy Milkdown, prefetch renderer, size-limit, DX
* quick wins Tier 5+6+7 - focus indicator, typewriter, CODEOWNERS, CHANGELOG, ROADMAP
* Tier 1+2+3 - DX, perf, refactor ExportService + spinner + Lighthouse CI
* Tier 4 - front-matter, wiki-links, ZIP, CodeMirror, TOC, search & replace
* Tier 5+6+7+8+9 - multi-select, workspaces, mermaid WYSIWYG, release-please, etc.

### Bug Fixes

* **dnd:** l'overlay d'import ne réagit plus aux drags internes

### Performance Improvements

* fluidité du resize éditeur (rAF + contain + prefetch différé)

## [0.5.0] - 2026-04-28 (Tier 5+6+7+8+9)

### Added

- **Multi-sélection sidebar** (`⌘`/`Ctrl`/`Shift`+clic) avec barre d'actions groupées : exporter en ZIP, fermer, désélectionner.
- **Workspaces / sessions nommées** persistés dans Dexie (table `workspaces`, schéma v3) - sauvegarde l'état d'onglets ouverts + actif, restauration via la palette `⌘⇧P`, modal dédié pour gérer (renommer / supprimer / mettre à jour).
- **Badge « lien cassé »** sur les fichiers dont le `FileSystemFileHandle` ne résout plus (déplacé / supprimé sur le disque). Détecté en arrière-plan au load et après chaque échec d'écriture.
- **Mode typewriter** (Tier 5 polish) : caret centrée verticalement (cf. iA Writer), via un `Compartment` CodeMirror reconfigurable à chaud - toggle via la palette, persisté en `localStorage`.
- **Focus indicator persistant** : liseré accent vertical à gauche de l'onglet actif dans la sidebar.
- **Mermaid live-preview en WYSIWYG** (Tier 8) - via l'API officielle Crepe `CodeBlockConfig.renderPreview`, le SVG est rendu dans le panneau d'aperçu de chaque bloc ` ```mermaid ` directement dans l'éditeur ; mermaid reste lazy-loadé.
- **OG image + meta tags Open Graph / Twitter** pour partage social.
- **Documentation** : `CHANGELOG.md` (Keep a Changelog), `ROADMAP.md` public, FAQ + comparatif (vs StackEdit / HackMD / Obsidian / iA Writer / Typora) + diagram Mermaid d'architecture dans `README.md`, recettes de debugging consolidées dans la doc de dev.
- **CI / DX** : `release-please` configuré (workflow + config + manifest), script `npm run preview:pages` qui simule le sous-chemin `/mdsh/` localement, scripts d'outillage local (audit a11y via axe-core, audit des deps), `.github/CODEOWNERS`.
- **Calibration Lighthouse** : budgets `.github/lighthouse-budget.json` calés sur le build local (script 350 / total 800 KB) avec marge ~30 %.
- **Veille deps** : audits `lucide-svelte` et `@milkdown/crepe` documentés dans la roadmap (lucide figé en `1.0.1` = dernière dispo, no-op ; Crepe `7.16` → `7.20` reporté en lot séparé pour régénérer les snapshots E2E sur Linux CI).

### Changed

- `vitest` `^2.1.9` → `^3.2.4`. Configuration inchangée (`environment: 'jsdom'` + `globals: true` toujours supportés).
- `vite.config.ts` : nouvelle tentative `manualChunks` conservatrice - seules les libs **lazy-loadées exclusivement** sont groupées (`marked`, `highlight.js`, `katex`, `jszip`, `js-yaml`). Mermaid et DOMPurify exclus pour éviter le bug `__vitePreload` rencontré lors de la première tentative. Build vérifié : entry n'importe statiquement que les chunks SvelteKit.

### Fixed

- **Workspaces - perte de données** : `closeMany({ trash: false })` supprimait les drafts à chaque switch de workspace. Ajout d'un flag `keepDB` qui retire l'onglet sans toucher la DB ; `restore()` ré-ouvre les fichiers manquants via `db.drafts.bulkGet`.
- **Mermaid renderPreview** : le token de validité du rendu était global au module, l'édition d'un bloc B annulait le rendu en cours du bloc A. Tracker désormais via `WeakMap<applyPreview, token>` pour invalider correctement par bloc.
- `unlinkFromDisk` : fonctionne désormais aussi pour les handles orphelins (pas de file dans le store), nécessaire au panneau « Liens disque ».

## [0.4.0] - 2026-04-28 (Tier 4)

### Added

- Front-matter YAML : `title` / `tags` / `author` / `date` / `created` extraits via `js-yaml` (lazy, ~26 KB gzip), titre prioritaire dans `document.title` et label sidebar, métadonnées rendues dans une `<aside>` discrète preview + PDF.
- Wiki-links `[[Cible]]` et `[[Cible|alias]]` - résolus au clic dans le mode lecture, créent le fichier absent (Obsidian-style), backlinks listés dans la sidebar.
- Filtre par tag dans la sidebar : chips cliquables, bouton « Tous » pour reset.
- Export ZIP (« Exporter tous les fichiers ») : un seul download au lieu de N téléchargements séquentiels, `jszip` lazy ~27 KB gzip, nom horodaté `mdsh-export-YYYY-MM-DD.zip`.
- Table des matières flottante en mode lecture : extraction h1-h3, scrollspy `IntersectionObserver`, smooth-scroll.
- Panneau « Liens disque » (palette → Gérer les liens disque) : liste les `FileSystemFileHandle` persistés, statuts ✓/⚠/✗, dissocier.
- Mode source en CodeMirror 6 - coloration syntaxique markdown, numéros de ligne, history, lazy-loadé.
- Search & replace in-file via `⌘F` - panel CodeMirror themed, bascule auto en mode source si appelé depuis WYSIWYG/lecture.

### Fixed

- `unlinkFromDisk` ne dissociait pas les orphelins (handle stocké sans file dans le store) - désormais retire le handle IDB avant de checker le file.
- ESLint `no-irregular-whitespace` (caractère ZWSP littéral) corrigé via `String.fromCharCode`.
- TOC : la colonne 220 px ne se masquait pas quand le contenu n'avait aucun heading.

### Changed

- `gray-matter` abandonné (dépend de `Buffer` Node, incompatible browser sans polyfill) → remplacé par `js-yaml` qui fonctionne nativement.

## [0.3.0] - 2026-04-28 (Tier 1+2+3)

### Added

- DX : `legacy-peer-deps=true` permanent dans `.npmrc`, `.editorconfig`, scripts npm `analyze` / `clean`.
- Détection plateforme : `⌘` / `Ctrl` détectés automatiquement, raccourcis affichés dans la bonne notation (Mac : `⌘N`, Win/Linux : `Ctrl+N`) sur 31 occurrences UI.
- Spinner toast pour les exports PDF/HTML longs : délai anti-flash 200 ms, `role="status"`, `aria-live`, animation respectant `prefers-reduced-motion`.
- Lighthouse CI sur chaque PR : audit Perf / A11y / Best Practices / SEO, A11y assertion stricte ≥ 0.95, budget configurable.
- Benchmark rendu : 50k chars + 10 mermaid en < 2s en CI (~80 ms en local).

### Changed

- Service d'export extrait dans `src/lib/services/export.ts` - fonctions pures, testables, étendables (Zip/DOCX/EPUB futurs).
- `reorder()` : transaction Dexie unique au lieu de N timers (gain mesurable dès 20+ fichiers).
- KaTeX fonts slim : retrait Fraktur / SansSerif / Script (-72 KiB sur les fonts précachées par le SW).
- Mermaid counter scopé en closure (élimine le state module global).

### Fixed

- Régression first-paint : tentative de `manualChunks` Vite annulée (Rolldown faisait remonter `mermaid` 2.5 Mio en static dans l'entry).

## [0.2.0] - 2026-04-24

### Added

- Sprint 1 (hardening) : XSS sanitisation via DOMPurify, CSP durcie (`frame-src 'none'`, `frame-ancestors 'none'`), corbeille persistée Dexie, focus trap, skip link, types partagés, constants centralisées.
- Sprint 2 (perf) : Milkdown lazy-loadé, prefetch renderer au idle, debounce SearchPanel, size-limit en CI, Dependabot, lefthook (pre-commit / pre-push).
- Sprint 3 (tests) : tests unitaires `fsa` / `print`, Playwright E2E (golden-path, palette, focus, a11y), snapshots visuels.

## [0.1.0] - 2026-04-17

### Added

- Init mdsh - éditeur markdown WYSIWYG SvelteKit + Svelte 5 + Milkdown Crepe.
- Modes WYSIWYG / source / lecture.
- Stockage Dexie (IndexedDB), debounce 400 ms.
- PWA offline (`vite-plugin-pwa`), `file_handlers`, `share_target`, `launchQueue`.
- Export Markdown / HTML / PDF.
- Palette de commandes ⌘⇧P.
- Recherche cross-fichiers ⌘⇧F.
- Mode focus ⌘⇧.
- Drag-drop import `.md`.
- File System Access API (save-to-disk, ⌘⇧S).
- Dark-mode-first, contraste WCAG AAA, raccourcis clavier.
