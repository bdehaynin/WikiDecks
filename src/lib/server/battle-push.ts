/** What a player's phone says after their opponent's move in a battle. */
export function battlePushText(move: {
  action: string;
  status: string;
  rival: string;
  /** Whether the player who gets the push attacks next. */
  yourTurn: boolean;
}): { title: string; body: string } {
  const { action, status, rival, yourTurn } = move;
  if (status === 'completed')
    return {
      title: `Your battle against ${rival} is over`,
      body: 'Open it to see the result and the rewards.',
    };
  if (action === 'submit_attack')
    return { title: `${rival} attacked you`, body: 'Answer the quiz to defend.' };
  if (status === 'deck_selection')
    return {
      title: `${rival} accepted your challenge`,
      body: 'Choose your deck to start the battle.',
    };
  if (action === 'submit_deck')
    return {
      title: `Your battle against ${rival} has started`,
      body: yourTurn ? 'You attack first. Pick a card.' : `${rival} attacks first.`,
    };
  return yourTurn
    ? { title: `Your turn against ${rival}`, body: 'Pick a card to attack with.' }
    : { title: `${rival} answered your attack`, body: "It's their turn to attack now." };
}
