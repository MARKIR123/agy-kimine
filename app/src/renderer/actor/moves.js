/* Moves as data. Each gives the `turns` of live.js for a strength k (0 nothing, 1 all of it): [bone, axis, degrees, up, forward].
   Axes are the model's own: 0 = x (front), 1 = y (her left), 2 = z (up). Bones the actor does not have are skipped. Written for the family's common proportions, tried on Gemini. */
window.ActorMoves={
 /* On a seat: thighs level, shins down with a small swing, hands towards the lap, front of the skirt over the knees. Her place moves too: the underside of a sitting leg is .47 m above her soles. t: idle clock */
 sit(k=1,t=0){const g=4*Math.sin(t*2*Math.PI),o=[];for(const[q,s]of[['L',1],['R',-1]])o.push(['thigh'+q,1,-80*k],['thigh'+q,0,3*s*k],['shin'+q,1,(70+g*s)*k],['arm'+q,1,-20*k],['fore'+q,1,-24*k]);return[...o,['skirtF',1,-56*k],['skirtL',0,8*k],['skirtR',0,-8*k],['skirtB',1,-6*k]]},
};
