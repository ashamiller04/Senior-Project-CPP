
//updates score
//Yay it works!
function addScore() {
    score = score + 1;

    var new_score = basic_header + score.toString();
    const h1element = document.getElementById('score').textContent = new_score;
}


//middleman to show details
function showDetails(exercise, problem, chest) {

    var image = document.getElementById(chest);
    var big_image = "images/big-chest.png";

    image.src = big_image;
    //do stuff to display address info around the chest with text

    //put in switch stmt for all exercises
    let chests = ex1_chests.get(problem.toString());


    var which_deets;
    var index;
    if (chest === 'chest1') {
        which_deets = "deets1";
        index = 0;
    }
    else if (chest === 'chest2') {
        which_deets = "deets2";
        index = 1;
    }
    else {
        which_deets = "deets3";
        index = 3;
    }

    var text = document.getElementById(which_deets);
    text.textContent = chests[index];
    text.style.opacity = 1;

}

//checks if the clicked chest is correct
function checkCorrect(exercise, problem, chest) {

    var correct_chest;
    var image;
    var dir = "images/";


    switch (exercise) {
        //9 lessons, 3 problems each

        case 1:
            switch (problem) {
                case 1:
                    correct_chest = "chest1";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest1").src = dir + "big-chest-correct.png";
                        addScore();

                        //this works!
                        setTimeout(goNextProb1, 2000, "P1", "p2");

                    }
                    document.getElementById('deets1').style.opacity = 0;
                    document.getElementById('deets2').style.opacity = 0;
                    document.getElementById('deets3').style.opacity = 0;

                    break;

                case 2:
                    correct_chest = "chest2";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest2").src = dir + "big-chest-correct.png";
                        addScore();

                        setTimeout(goNextProb1, 2000, "P1", "p3");

                    }
                    document.getElementById('deets1').style.opacity = 0;
                    document.getElementById('deets2').style.opacity = 0;
                    document.getElementById('deets3').style.opacity = 0;

                    break;

                case 3:
                    correct_chest = "chest2";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest2").src = dir + "big-chest-correct.png";
                        addScore();

                        alert("You Did It! Yayyyyyy");

                        //unhide chest 3
                        var chest3 = document.getElementById("chest3");
                        chest3.style.opacity = 1;

                        setTimeout(goNextProb2, 2000, "P2", "p1");

                    }
                    document.getElementById('deets1').style.opacity = 0;
                    document.getElementById('deets2').style.opacity = 0;
                    document.getElementById('deets3').style.opacity = 0;

                    break;
            }
            break;

        case 2:
            switch (problem) {
                case 1:
                    correct_chest = "chest3";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest3").src = dir + "big-chest-correct.png";
                        addScore();

                        //this works!
                        setTimeout(goNextProb2, 2000, "P2", "p2");

                    }
                    break;

                case 2:
                    correct_chest = "chest1";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest1").src = dir + "big-chest-correct.png";
                        addScore();

                        setTimeout(goNextProb2, 2000, "P2", "p3");

                    }
                    break;

                case 3:
                    correct_chest = "chest3";
                    if (chest !== correct_chest) {
                        alert("Incorrect"); //testing, will remove later
                        image = document.getElementById(chest);
                        image.src = "images/chest.png";
                    }
                    else {
                        document.getElementById("chest3").src = dir + "big-chest-correct.png";
                        addScore();

                        alert("You Did It! Yayyyyyy");

                        //setTimeout(goNextProb3, 2000, "P3", "p1");

                    }
                    break;
            }
            break;

        default:

            break;
    }

}