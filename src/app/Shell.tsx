// The app frame: loads saved data, shows onboarding the first time, then
// the screen for the current address with the tab bar.

import { useEffect, useState } from 'preact/hooks';
import { Cooking } from '../screens/Cooking';
import { DataStatus } from '../screens/DataStatus';
import { MealPrep } from '../screens/MealPrep';
import { Recap } from '../screens/Recap';
import { Scan } from '../screens/Scan';
import { OfflineBar } from '../screens/Install';
import { Onboarding } from '../screens/Onboarding';
import { PantryScreen } from '../screens/Pantry';
import { PlanScreen } from '../screens/Plan';
import { RecipeDetail } from '../screens/RecipeDetail';
import { RecipesScreen } from '../screens/Recipes';
import { SettingsScreen } from '../screens/Settings';
import { ShoppingScreen } from '../screens/Shopping';
import { ShoppingMode } from '../screens/ShoppingMode';
import { TabBar } from '../ui/kit';
import { useOwnFood } from './actions';
import { requestPersistence } from './db';
import { loadPhotos } from './photos';
import { usePriceData } from './prices';
import { type Route as RouteInfo, useRoute } from './router';
import { isLoaded, loadData, useApp } from './state';

export function Shell() {
  const d = useApp();
  const route = useRoute();
  const [ready, setReady] = useState(isLoaded());

  useEffect(() => {
    if (!ready) void Promise.all([loadData(), loadPhotos()]).then(() => setReady(true));
    void requestPersistence();
  }, []);

  // On opening, and when the app comes back to the screen on a new day.
  useEffect(() => {
    if (!ready) return;
    const check = () => document.visibilityState === 'visible' && useOwnFood();
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [ready]);

  const prices = usePriceData(d.settings);

  if (!ready) return <div class="boot" aria-busy="true" />;
  return (
    <>
      <OfflineBar />
      <Route route={route} prices={prices} onboarded={d.settings.onboarded} />
    </>
  );
}

function Route({ route, prices, onboarded }: { route: RouteInfo; prices: ReturnType<typeof usePriceData>; onboarded: boolean }) {
  if (route.name === 'data') return <DataStatus />;
  if (!onboarded) return <Onboarding />;

  switch (route.name) {
    case 'recipe':
      return <RecipeDetail key={route.param} id={route.param ?? ''} mealParam={route.query.get('meal')} prices={prices} />;
    case 'cook':
      return <Cooking key={route.param} id={route.param ?? ''} mealParam={route.query.get('meal')} />;
    case 'shop':
      return <ShoppingMode key={route.param} prices={prices} store={route.param} />;
    case 'settings':
      return <SettingsScreen section={route.param} />;
    case 'prep':
      return <MealPrep />;
    case 'recap':
      return <Recap />;
    case 'scan':
      return <Scan />;
  }

  const tab = ['recipes', 'shopping', 'pantry'].includes(route.name) ? route.name : 'plan';
  return (
    <>
      {tab === 'plan' && <PlanScreen prices={prices} />}
      {tab === 'recipes' && <RecipesScreen prices={prices} />}
      {tab === 'shopping' && <ShoppingScreen prices={prices} />}
      {tab === 'pantry' && <PantryScreen prices={prices} />}
      <TabBar active={tab} />
    </>
  );
}
