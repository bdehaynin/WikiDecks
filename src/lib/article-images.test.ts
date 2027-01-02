import { describe, expect, it } from 'vitest';
import {
  articleImageFileName,
  articleImagePriority,
  isArticleImage,
  isInterfaceGraphic,
  articleImagesInReadingOrder,
} from './article-images';

describe('article artwork filtering', () => {
  it.each([
    'File:OOjs_UI_icon_edit-ltr.svg',
    'Nuvola_apps_important.svg',
    'Crystal_Clear_app_kedit.svg',
    'Ambox_important.svg',
    'Blue_pencil.svg',
    'Red_question_mark.svg',
    'Question_book-new.svg',
    'Disambig_gray.svg',
    'Stub_icon.svg',
    'Medal-Blank.svg',
    'Blank_medal.png',
    'Symbol_support_vote.svg',
    'Recording.ogg',
    'Film.webm',
    'Paper.pdf',
    'Slides.djvu',
    'Notes.txt',
  ])('rejects non-artwork %s', (name) => {
    expect(isArticleImage(name)).toBe(false);
  });

  it.each([
    'File:Village_church.jpg',
    'Brain_diagram.svg',
    'Flag_of_Canada.svg',
    'Europe_location_map.png',
    'Crystal_Palace.jpg',
    'Olympic_gold_medal.png',
    'Question_mark_butterfly.jpg',
    'Landscape.tif',
  ])('keeps genuine illustrations %s', (name) => {
    expect(isArticleImage(name)).toBe(true);
  });

  it('checks the original SVG filename rather than its rasterized thumbnail name', () => {
    const url =
      'https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/OOjs_UI_icon_edit-ltr.svg/1000px-OOjs_UI_icon_edit-ltr.svg.png';
    expect(articleImageFileName(url)).toBe('OOjs UI icon edit-ltr.svg');
    expect(isArticleImage(url)).toBe(false);
    expect(articleImageFileName('File:Caf%C3%A9.jpg')).toBe('Café.jpg');
    expect(isArticleImage('File:Invalid%ZZ.jpg')).toBe(false);
  });

  it('ranks photos/diagrams ahead of maps, then flags', () => {
    expect(articleImagePriority('Bird.jpg')).toBeLessThan(
      articleImagePriority('Bird_range_map.png'),
    );
    expect(articleImagePriority('Bird_range_map.png')).toBeLessThan(
      articleImagePriority('Flag_of_Canada.svg'),
    );
  });

  it('ranks signatures and globe locators below pictures', () => {
    for (const name of ['Ada_Lovelace_signature.svg', 'NZL_orthographic_NaturalEarth.svg'])
      expect(articleImagePriority(name)).toBeGreaterThan(articleImagePriority('Portrait.jpg'));
  });

  it('requires an article-source reference, excluding transcluded stub art and comments', () => {
    const shown = (file: string, wikitext: string) =>
      articleImagesInReadingOrder([file], wikitext).length === 1;
    expect(shown('File:Delphi Platon statue 1.jpg', 'A biography. {{Educationist-stub}}')).toBe(
      false,
    );
    expect(shown('File:Old portrait.jpg', '<!-- [[File:Old portrait.jpg]] -->')).toBe(false);
    expect(shown('File:Actual portrait.jpg', '{{Infobox person|image=Actual_portrait.jpg}}')).toBe(
      true,
    );
    expect(shown('File:Local map.svg', '[[File:Local_map.svg|thumb|Location]]')).toBe(true);
  });

  it('puts the files in the order the article shows them, not alphabetically', () => {
    expect(
      articleImagesInReadingOrder(
        ['File:2016 Fan.jpg', 'File:Blocks.png', 'File:Stub.svg', 'File:World.jpg'],
        '{{Infobox|image=World.jpg}} Text. [[File:Blocks.png|thumb]] More. [[File:2016_Fan.jpg]]',
      ),
    ).toEqual(['File:World.jpg', 'File:Blocks.png', 'File:2016 Fan.jpg']);
  });
});

it('withholds the listed pictures, as a file name or a thumbnail address', () => {
  expect(isArticleImage('File:Virgin_Killer.jpg')).toBe(false);
  expect(
    isArticleImage(
      'https://upload.wikimedia.org/wikipedia/commons/0/03/Nude_people_at_Praia_do_Abric%C3%B3.jpg',
    ),
  ).toBe(false);
  expect(
    isArticleImage(
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/d/d0/Bundu_girls_whitened.jpg/330px-Bundu_girls_whitened.jpg?utm_source=x',
    ),
  ).toBe(false);
});

it('knows the icons and empty spacers of results tables', () => {
  for (const name of [
    'TransparentPlaceholder.png',
    'Blank.svg',
    'Red_card.svg',
    'Double_yellow_card.svg',
    '1downarrow_red.svg',
    'Green_Arrow_Up.svg',
    'Green_Arrow_Up_Darker.svg',
    'Right_arrow.svg',
    'Injury_icon_2.svg',
    'TV-icon-2.svg',
    'Soccerball_shade.svg',
    'Blue_x.svg',
    'Yes_check.svg',
    '031tick.png',
    'Action_lock_2_-_orange.svg',
    'Lock-gray-alt-2.svg',
    'Bronze_medal_blank.svg',
    'Gold_medal_with_cup.svg',
    'Bronze_medal_(Americas).svg',
    'Flag_of_None.svg',
    '23Flag(Plain)W.svg',
    'HD_transparent_picture.png',
    'Solid_blue.svg',
  ])
    expect(isInterfaceGraphic(name), name).toBe(true);
  expect(
    isInterfaceGraphic(
      'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e7/Red_card.svg/1280px-Red_card.svg.png?utm_source=en.wikipedia.org',
    ),
  ).toBe(true);
  for (const name of [
    'YouTube_2024.svg',
    'Christian_cross.svg',
    'Blank_vowel_trapezoid.svg',
    'Arrow_Lakes_Generating_Station.jpg',
    'Tick.jpg',
    'Solid_Snake.png',
    'Solid_oxide_fuel_cell.svg',
    'Placeholder_(band).jpg',
    'Red_X_(film).jpg',
    'Icon_Aircraft.jpg',
    'Green_Arrow.jpg',
    'Lock-in_amplifier.svg',
    'Evers_baseball_card.jpg',
    '/card-map/48.850,2.350.svg',
  ])
    expect(isInterfaceGraphic(name), name).toBe(false);
  expect(articleImagePriority('Colours_of_Cork.svg')).toBeGreaterThan(
    articleImagePriority('Cork_final_2009.jpg'),
  );
});
