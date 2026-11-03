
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
}

//checks if the clicked chest is correct
function checkCorrect(exercise, problem, chest) {

    var correct_chest = "chest1";
    var dir = "images/";


    switch (exercise) {
        //9 lessons, 3 problems each

        case 1:
            switch (problem) {
                case 1:
                    if (chest !== correct_chest) {
                        alert("Incorrect");
                    }
                    else {
                        document.getElementById("chest1").src = dir + "big-chest-correct.png";
                        addScore();
                        goNextProb(exercise, "p2");

                    }

                    break;

                case 2:
                    break;
            }
            break;

        case 2:

            break;

        default:

            break;
    }

}